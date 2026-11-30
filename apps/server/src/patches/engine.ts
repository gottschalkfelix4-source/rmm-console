import { EventEmitter } from 'node:events';
import { and, eq, inArray, lt, notInArray, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import type { PatchCategory, PatchJobItem, PatchManager } from '../db/schema.js';
import { isAgentOnline, type MeshClient } from '../mesh/client.js';
import type { MeshNode } from '../mesh/types.js';
import { loadSiteIndex, type SiteRef } from '../services/devices.js';
import { installCommand, parseOutput, patchFamily, patchKey, scanCommand, type ParsedOutput } from './scripts.js';

export type Policy = typeof schema.patchPolicies.$inferSelect;
export type DeviceState = typeof schema.patchDeviceState.$inferSelect;
export type DevicePatch = typeof schema.devicePatches.$inferSelect;
export type PatchJob = typeof schema.patchJobs.$inferSelect;

export type Approval = { state: 'approved' | 'declined' | 'pending'; source: 'manual' | 'policy' | null };

/** Gesamtzustand eines Geräts in der Patch-Ansicht (Reihenfolge = Dringlichkeit) */
export const DEVICE_PATCH_STATUS = ['error', 'install-pending', 'reboot', 'approval-pending', 'not-scanned', 'ok', 'unsupported'] as const;
export type DevicePatchStatus = (typeof DEVICE_PATCH_STATUS)[number];

export interface PatchEngineOptions {
  log: (level: 'info' | 'warn' | 'error', msg: string) => void;
  /** Gleichzeitig laufende Aufträge */
  maxParallel?: number;
}

const HOUR = 3_600_000;
const SCAN_TIMEOUT = 20 * 60_000;
const INSTALL_TIMEOUT = 3 * HOUR;
const QUEUE_EXPIRY = 24 * HOUR;
const ERROR_RETRY = HOUR;

const conflict = (msg: string) => Object.assign(new Error(msg), { statusCode: 409 });

/**
 * Patch-Management: sucht über den Agenten nach fehlenden Updates (Windows Update, apt, dnf),
 * wertet Richtlinien und Freigaben aus und installiert genehmigte Patches im Wartungsfenster
 * oder auf Anforderung. Alle Arbeiten laufen als Aufträge in einer Warteschlange.
 * Ereignis 'changed', sobald sich Aufträge oder Patch-Zustände ändern.
 */
export class PatchEngine extends EventEmitter {
  private policies: Policy[] = [];
  private approvals = new Map<string, typeof schema.patchApprovals.$inferSelect>();
  private states = new Map<string, DeviceState>();
  private queue: PatchJob[] = [];
  private running = new Map<string, PatchJob>();
  private timers: NodeJS.Timeout[] = [];
  private ticking = false;

  constructor(
    private mesh: MeshClient,
    private opts: PatchEngineOptions,
  ) {
    super();
  }

  // ---- Lebenszyklus -----------------------------------------------------------

  async start() {
    await this.seedDefaultPolicy();
    await this.reloadPolicies();
    for (const a of await db.select().from(schema.patchApprovals)) this.approvals.set(a.patchKey, a);
    for (const s of await db.select().from(schema.patchDeviceState)) this.states.set(s.nodeId, s);

    // Aufträge, die beim Beenden liefen, sind verloren – Ergebnis zeigt der nächste Scan
    await db
      .update(schema.patchJobs)
      .set({ status: 'failed', message: 'Abgebrochen: Server wurde neu gestartet', finishedAt: new Date() })
      .where(eq(schema.patchJobs.status, 'running'));
    this.queue = await db.select().from(schema.patchJobs).where(eq(schema.patchJobs.status, 'queued')).orderBy(schema.patchJobs.createdAt);

    this.mesh.on('devices', () => this.pump());
    this.timers.push(setInterval(() => this.tick(), 60_000));
    this.timers.push(setInterval(() => this.cleanup().catch(() => {}), 6 * HOUR));
    setTimeout(() => this.tick(), 10_000);
    this.opts.log('info', `[patches] gestartet: ${this.policies.length} Richtlinien, ${this.queue.length} Aufträge in der Warteschlange`);
  }

  stop() {
    this.timers.forEach(clearInterval);
  }

  private async seedDefaultPolicy() {
    const existing = await db.select({ id: schema.patchPolicies.id }).from(schema.patchPolicies).limit(1);
    if (existing.length) return;
    // Sicherer Standard: suchen und Sicherheitsupdates freigeben, aber nicht automatisch installieren
    await db.insert(schema.patchPolicies).values({
      name: 'Standard',
      autoApprove: ['security', 'critical', 'definition'],
      scanIntervalHours: 12,
      installDays: [],
      installTime: '03:00',
      windowHours: 3,
      rebootMode: 'if-required',
    });
  }

  async reloadPolicies() {
    this.policies = await db.select().from(schema.patchPolicies).orderBy(schema.patchPolicies.createdAt);
    this.emit('changed');
  }

  // ---- Richtlinien und Freigaben ---------------------------------------------------

  /** Spezifischste aktive Richtlinie für ein Gerät (Standort vor Kunde vor Service-Organisation) */
  policyFor(site: SiteRef | undefined): Policy | null {
    const active = this.policies.filter((p) => p.enabled);
    return (
      (site && active.find((p) => p.siteId === site.id)) ||
      (site && active.find((p) => !p.siteId && p.customerId === site.customerId)) ||
      active.find((p) => !p.siteId && !p.customerId) ||
      null
    );
  }

  approvalOf(key: string, category: PatchCategory, policy: Policy | null): Approval {
    const manual = this.approvals.get(key);
    if (manual) return { state: manual.state, source: 'manual' };
    if (policy?.autoApprove.includes(category)) return { state: 'approved', source: 'policy' };
    return { state: 'pending', source: null };
  }

  manualApproval(key: string) {
    return this.approvals.get(key) ?? null;
  }

  async setApproval(keys: string[], state: 'approved' | 'declined' | null, by: string) {
    if (!keys.length) return;
    if (state === null) {
      await db.delete(schema.patchApprovals).where(inArray(schema.patchApprovals.patchKey, keys));
      keys.forEach((k) => this.approvals.delete(k));
    } else {
      const titles = new Map(
        (await db.select({ k: schema.devicePatches.patchKey, t: schema.devicePatches.title }).from(schema.devicePatches).where(inArray(schema.devicePatches.patchKey, keys))).map((r) => [r.k, r.t]),
      );
      const rows = keys.map((k) => ({ patchKey: k, state, title: titles.get(k) ?? k, decidedBy: by, decidedAt: new Date() }));
      const saved = await db
        .insert(schema.patchApprovals)
        .values(rows)
        .onConflictDoUpdate({
          target: schema.patchApprovals.patchKey,
          set: { state: sql`excluded.state`, decidedBy: sql`excluded.decided_by`, decidedAt: sql`excluded.decided_at` },
        })
        .returning();
      saved.forEach((a) => this.approvals.set(a.patchKey, a));
    }
    this.emit('changed');
  }

  stateOf(nodeId: string) {
    return this.states.get(nodeId) ?? null;
  }

  /** Gesamtzustand eines Geräts aus Scan-Ergebnis und fehlenden Patches */
  statusOf(node: MeshNode, missing: { approval: Approval }[]): DevicePatchStatus {
    if (patchFamily(node) === 'unsupported') return 'unsupported';
    const st = this.states.get(node._id);
    if (st?.manager === 'unsupported') return 'unsupported';
    const failedLast = st?.lastErrorAt && (!st.lastScanAt || st.lastErrorAt > st.lastScanAt);
    if (failedLast) return 'error';
    if (!st?.lastScanAt) return 'not-scanned';
    if (missing.some((m) => m.approval.state === 'approved')) return 'install-pending';
    if (st.rebootRequired) return 'reboot';
    if (missing.some((m) => m.approval.state === 'pending')) return 'approval-pending';
    return 'ok';
  }

  // ---- Aufträge -------------------------------------------------------------------

  activeJobs(nodeId?: string) {
    const list = [...this.running.values(), ...this.queue];
    return nodeId ? list.filter((j) => j.nodeId === nodeId) : list;
  }

  async enqueue(
    node: MeshNode,
    kind: 'scan' | 'install',
    trigger: 'manual' | 'schedule',
    opts: { onlyKeys?: string[] | null; reboot?: boolean; requestedBy?: string | null } = {},
  ): Promise<PatchJob> {
    if (patchFamily(node) === 'unsupported') throw conflict('Patch-Management wird für dieses Betriebssystem nicht unterstützt');
    const sameKeys = (a: string[] | null | undefined, b: string[] | null | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const dup = this.queue.find((j) => j.nodeId === node._id && j.kind === kind && (kind === 'scan' || sameKeys(j.onlyKeys, opts.onlyKeys)));
    if (dup) return dup;
    if (kind === 'scan') {
      const run = this.running.get(node._id);
      if (run?.kind === 'scan') return run;
    }
    const [job] = await db
      .insert(schema.patchJobs)
      .values({
        nodeId: node._id,
        deviceName: node.name,
        kind,
        trigger,
        onlyKeys: opts.onlyKeys ?? null,
        reboot: opts.reboot ?? false,
        requestedBy: opts.requestedBy ?? null,
      })
      .returning();
    this.queue.push(job!);
    this.emit('changed');
    this.pump();
    return job!;
  }

  /** Startet wartende Aufträge, solange Plätze frei und die Geräte erreichbar sind. */
  private pump() {
    const max = this.opts.maxParallel ?? 8;
    if (!this.mesh.connected) return;
    for (const job of [...this.queue]) {
      if (this.running.size >= max) break;
      if (this.running.has(job.nodeId)) continue;
      const node = this.mesh.nodes.get(job.nodeId);
      if (!node) {
        this.dequeue(job);
        void this.finish(job, 'failed', { message: 'Gerät existiert nicht mehr' });
        continue;
      }
      if (!isAgentOnline(node)) continue;
      this.dequeue(job);
      void this.run(job, node);
    }
  }

  private dequeue(job: PatchJob) {
    this.queue = this.queue.filter((j) => j.id !== job.id);
  }

  private async run(job: PatchJob, node: MeshNode) {
    this.running.set(job.nodeId, job);
    job.status = 'running';
    job.startedAt = new Date();
    await db.update(schema.patchJobs).set({ status: 'running', startedAt: job.startedAt }).where(eq(schema.patchJobs.id, job.id));
    this.emit('changed');
    try {
      if (job.kind === 'scan') {
        const res = await this.scan(node);
        await this.finish(job, res.error ? 'failed' : 'succeeded', {
          message: res.error ?? (res.missing === 1 ? '1 fehlender Patch gefunden' : `${res.missing} fehlende Patches gefunden`),
          rebootRequired: res.rebootRequired,
        });
      } else {
        await this.install(job, node);
      }
    } catch (err) {
      await this.finish(job, 'failed', { message: (err as Error).message });
    } finally {
      this.running.delete(job.nodeId);
      this.emit('changed');
      this.pump();
    }
  }

  private async finish(job: PatchJob, status: PatchJob['status'], data: Partial<PatchJob>) {
    Object.assign(job, data, { status, finishedAt: new Date() });
    await db
      .update(schema.patchJobs)
      .set({ ...data, status, finishedAt: job.finishedAt })
      .where(eq(schema.patchJobs.id, job.id));
    this.emit('changed');
  }

  // ---- Scan --------------------------------------------------------------------------

  private async scan(node: MeshNode): Promise<{ error: string | null; missing: number; rebootRequired: boolean; parsed: ParsedOutput | null }> {
    const family = patchFamily(node) as 'windows' | 'linux';
    const cmd = scanCommand(family);
    let parsed: ParsedOutput;
    try {
      const output = await this.mesh.runCommands(node._id, cmd.type, cmd.cmds, SCAN_TIMEOUT);
      parsed = parseOutput(output);
      if (!parsed.manager) throw new Error(`Unerwartete Antwort des Agenten: ${output.trim().slice(0, 200) || '(leer)'}`);
    } catch (err) {
      const error = (err as Error).message;
      await this.saveState(node._id, { manager: family === 'windows' ? 'windows' : (this.states.get(node._id)?.manager ?? 'apt'), lastScanError: error, lastErrorAt: new Date() });
      return { error, missing: 0, rebootRequired: false, parsed: null };
    }

    const manager = parsed.manager!;
    const error = parsed.errors[0] ?? null;
    // Bei Fehlern nur ergänzen, nicht als installiert markieren – die Liste ist dann evtl. unvollständig
    if (manager !== 'unsupported') await this.syncPatches(node._id, manager, parsed, !error);
    const now = new Date();
    await this.saveState(
      node._id,
      error
        ? { manager, lastScanError: error, lastErrorAt: now, rebootRequired: parsed.rebootRequired }
        : { manager, lastScanAt: now, lastScanError: null, rebootRequired: parsed.rebootRequired },
    );
    return { error, missing: parsed.patches.length, rebootRequired: parsed.rebootRequired, parsed };
  }

  private async syncPatches(nodeId: string, manager: PatchManager, parsed: ParsedOutput, complete: boolean) {
    const now = new Date();
    const rows = parsed.patches.map((p) => ({
      nodeId,
      patchKey: patchKey(manager, p),
      packageId: p.packageId,
      title: p.title,
      kb: p.kb,
      category: p.category,
      severity: p.severity,
      version: p.version,
      fromVersion: p.fromVersion,
      sizeBytes: p.sizeBytes,
      releasedAt: p.releasedAt,
      status: 'missing' as const,
      firstSeenAt: now,
      lastSeenAt: now,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      await db
        .insert(schema.devicePatches)
        .values(rows.slice(i, i + 500))
        .onConflictDoUpdate({
          target: [schema.devicePatches.nodeId, schema.devicePatches.patchKey],
          set: {
            title: sql`excluded.title`,
            kb: sql`excluded.kb`,
            category: sql`excluded.category`,
            severity: sql`excluded.severity`,
            fromVersion: sql`excluded.from_version`,
            sizeBytes: sql`excluded.size_bytes`,
            releasedAt: sql`excluded.released_at`,
            status: 'missing',
            lastSeenAt: now,
            installedAt: null,
          },
        });
    }
    if (!complete) return;

    const keys = rows.map((r) => r.patchKey);
    const packages = new Set(rows.map((r) => r.packageId));
    const gone = await db
      .select({ key: schema.devicePatches.patchKey, packageId: schema.devicePatches.packageId })
      .from(schema.devicePatches)
      .where(
        and(
          eq(schema.devicePatches.nodeId, nodeId),
          eq(schema.devicePatches.status, 'missing'),
          keys.length ? notInArray(schema.devicePatches.patchKey, keys) : undefined,
        ),
      );
    if (!gone.length) return;
    // Linux: neuere Version desselben Pakets verfügbar → alter Eintrag ist überholt, nicht installiert
    const superseded = gone.filter((g) => manager !== 'windows' && packages.has(g.packageId)).map((g) => g.key);
    const installed = gone.filter((g) => !superseded.includes(g.key)).map((g) => g.key);
    if (superseded.length) {
      await db.delete(schema.devicePatches).where(and(eq(schema.devicePatches.nodeId, nodeId), inArray(schema.devicePatches.patchKey, superseded)));
    }
    if (installed.length) {
      await db
        .update(schema.devicePatches)
        .set({ status: 'installed', installedAt: now, lastError: null })
        .where(and(eq(schema.devicePatches.nodeId, nodeId), inArray(schema.devicePatches.patchKey, installed)));
    }
  }

  private async saveState(nodeId: string, data: Partial<DeviceState> & { manager: PatchManager }) {
    const [row] = await db
      .insert(schema.patchDeviceState)
      .values({ nodeId, ...data })
      .onConflictDoUpdate({ target: schema.patchDeviceState.nodeId, set: data })
      .returning();
    this.states.set(nodeId, row!);
  }

  // ---- Installation ---------------------------------------------------------------

  private async install(job: PatchJob, node: MeshNode) {
    const family = patchFamily(node) as 'windows' | 'linux';
    const sites = await loadSiteIndex();
    const policy = this.policyFor(sites.get(node.meshid));

    const missing = await this.missingFor(node._id);
    const targets = job.onlyKeys
      ? missing.filter((p) => job.onlyKeys!.includes(p.patchKey))
      : missing.filter((p) => this.approvalOf(p.patchKey, p.category, policy).state === 'approved');
    if (!targets.length) {
      await this.finish(job, 'succeeded', { message: job.onlyKeys ? 'Die ausgewählten Patches fehlen nicht mehr' : 'Keine genehmigten Patches ausstehend' });
      return;
    }

    job.items = targets.map((t) => ({ key: t.patchKey, title: t.title }));
    await db.update(schema.patchJobs).set({ items: job.items }).where(eq(schema.patchJobs.id, job.id));
    this.emit('changed');

    const cmd = installCommand(family, [...new Set(targets.map((t) => t.packageId))]);
    const output = await this.mesh.runCommands(node._id, cmd.type, cmd.cmds, INSTALL_TIMEOUT);
    const parsed = parseOutput(output);
    if (!parsed.manager) throw new Error(`Unerwartete Antwort des Agenten: ${output.trim().slice(0, 200) || '(leer)'}`);

    // Ergebnis über einen frischen Scan bestätigen
    const after = await this.scan(node);
    const stillMissing = new Set((await this.missingFor(node._id)).map((p) => p.patchKey));
    const resultById = new Map(parsed.results.map((r) => [r.packageId, r]));
    const installError = parsed.errors[0];

    const items: PatchJobItem[] = targets.map((t) => {
      const res = resultById.get(t.packageId);
      const ok = res ? res.ok : after.error ? !installError : !stillMissing.has(t.patchKey);
      return ok
        ? { key: t.patchKey, title: t.title, result: 'installed' }
        : { key: t.patchKey, title: t.title, result: 'failed', error: res?.message || installError || 'Nach der Installation weiterhin fehlend' };
    });

    const now = new Date();
    for (const it of items) {
      await db
        .update(schema.devicePatches)
        .set(it.result === 'failed' ? { lastError: it.error ?? null } : { status: 'installed', installedAt: now, lastError: null })
        .where(and(eq(schema.devicePatches.nodeId, node._id), eq(schema.devicePatches.patchKey, it.key)));
    }

    const rebootRequired = after.rebootRequired || parsed.rebootRequired;
    let rebooted = false;
    if (job.reboot && rebootRequired && items.some((i) => i.result === 'installed')) {
      this.mesh.fire({ action: 'poweraction', nodeids: [node._id], actiontype: 3 });
      rebooted = true;
    }
    await this.saveState(node._id, { manager: parsed.manager, lastInstallAt: now, rebootRequired: rebootRequired && !rebooted });

    const ok = items.filter((i) => i.result === 'installed').length;
    const status = ok === items.length ? 'succeeded' : ok === 0 ? 'failed' : 'partial';
    const parts = [`${ok} von ${items.length} ${items.length === 1 ? 'Patch' : 'Patches'} installiert`];
    if (rebooted) parts.push('Neustart ausgelöst');
    else if (rebootRequired) parts.push('Neustart erforderlich');
    if (status !== 'succeeded' && installError) parts.push(installError);
    await this.finish(job, status, { items, rebootRequired, rebooted, message: parts.join(' · ') });
  }

  private missingFor(nodeId: string) {
    return db
      .select()
      .from(schema.devicePatches)
      .where(and(eq(schema.devicePatches.nodeId, nodeId), eq(schema.devicePatches.status, 'missing')));
  }

  // ---- Zeitplan ----------------------------------------------------------------------

  /** Schlüssel des gerade laufenden Wartungsfensters einer Richtlinie oder null */
  static activeWindow(policy: Policy, now = new Date()): string | null {
    if (!policy.installDays.length) return null;
    const [h, m] = policy.installTime.split(':').map(Number);
    for (const offset of [0, 1]) {
      const start = new Date(now);
      start.setDate(start.getDate() - offset);
      start.setHours(h ?? 3, m ?? 0, 0, 0);
      if (!policy.installDays.includes(start.getDay())) continue;
      const end = start.getTime() + policy.windowHours * HOUR;
      if (now.getTime() >= start.getTime() && now.getTime() < end) return `${policy.id}@${start.toISOString()}`;
    }
    return null;
  }

  /** Nächster Beginn eines Wartungsfensters nach jetzt (für die Anzeige) */
  static nextWindow(policy: Policy, now = new Date()): Date | null {
    if (!policy.installDays.length) return null;
    const [h, m] = policy.installTime.split(':').map(Number);
    for (let offset = 0; offset <= 7; offset++) {
      const start = new Date(now);
      start.setDate(start.getDate() + offset);
      start.setHours(h ?? 3, m ?? 0, 0, 0);
      if (policy.installDays.includes(start.getDay()) && start.getTime() > now.getTime()) return start;
    }
    return null;
  }

  private async tick() {
    if (this.ticking || !this.mesh.connected) return;
    this.ticking = true;
    try {
      const sites = await loadSiteIndex();
      const now = Date.now();
      for (const node of this.mesh.nodes.values()) {
        if (patchFamily(node) === 'unsupported' || !isAgentOnline(node)) continue;
        const policy = this.policyFor(sites.get(node.meshid));
        if (!policy) continue;
        const st = this.states.get(node._id);
        if (st?.manager === 'unsupported') continue;

        // Regelmäßiger Scan; nach einem Fehler früher erneut versuchen
        const lastOk = st?.lastScanAt?.getTime() ?? 0;
        const lastErr = st?.lastErrorAt?.getTime() ?? 0;
        const due = lastErr > lastOk ? lastErr + ERROR_RETRY : lastOk + policy.scanIntervalHours * HOUR;
        if (now >= due) await this.enqueue(node, 'scan', 'schedule');

        // Wartungsfenster: genehmigte Patches einmal je Fenster installieren
        const win = PatchEngine.activeWindow(policy, new Date(now));
        if (win && st?.lastWindowKey !== win && st?.lastScanAt) {
          const missing = await this.missingFor(node._id);
          if (missing.some((p) => this.approvalOf(p.patchKey, p.category, policy).state === 'approved')) {
            await this.saveState(node._id, { manager: st.manager, lastWindowKey: win });
            await this.enqueue(node, 'install', 'schedule', { reboot: policy.rebootMode === 'if-required' });
          }
        }
      }

      // Aufträge für Geräte, die zu lange nicht erreichbar waren, verwerfen
      for (const job of [...this.queue]) {
        if (now - job.createdAt.getTime() > QUEUE_EXPIRY) {
          this.dequeue(job);
          await this.finish(job, 'failed', { message: 'Gerät war 24 Stunden nicht erreichbar' });
        }
      }
      this.pump();
    } catch (err) {
      this.opts.log('error', `[patches] Zeitplan: ${(err as Error).message}`);
    } finally {
      this.ticking = false;
    }
  }

  private async cleanup() {
    const cutoff = new Date(Date.now() - 90 * 24 * HOUR);
    await db.delete(schema.patchJobs).where(lt(schema.patchJobs.createdAt, cutoff));
    await db.delete(schema.devicePatches).where(and(eq(schema.devicePatches.status, 'installed'), lt(schema.devicePatches.installedAt, cutoff)));
  }
}
