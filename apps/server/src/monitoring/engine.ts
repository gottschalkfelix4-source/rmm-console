import { EventEmitter } from 'node:events';
import { and, eq, gte, lt, ne, sql } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import type { CheckType, DiskSample } from '../db/schema.js';
import { isAgentOnline, type MeshClient } from '../mesh/client.js';
import { loadSiteIndex, shortId, type SiteRef } from '../services/devices.js';
import { diskCommand, parseDiskOutput, platformOf, usedPercent } from './disks.js';
import type { Notifier } from './notifier.js';

type Rule = typeof schema.monitorRules.$inferSelect;
type AlertRow = typeof schema.alerts.$inferSelect;
export type CheckStateValue = 'ok' | 'warning' | 'failed' | 'nodata';

interface StateEntry {
  state: CheckStateValue;
  value: number | null;
  detail: string | null;
  since: number;
  updatedAt: number;
}

interface Sample {
  ts: number;
  cpu: number | null;
  memory: number | null;
}

export type DeviceHealth = 'ok' | 'warning' | 'failed';

export interface MonitoringOptions {
  intervalSec: number;
  diskIntervalMin: number;
  retentionDays: number;
  log: (level: 'info' | 'warn' | 'error', msg: string) => void;
}

const key = (nodeId: string, ruleId: string) => `${nodeId}|${ruleId}`;
const pct = (v: number) => `${Math.round(v)} %`;
const gb = (bytes: number) => `${(bytes / 1024 ** 3).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB`;

/**
 * Sammelt Messwerte über MeshCentral, wertet die Überwachungsregeln aus und
 * verwaltet daraus Prüfzustände und Alarme. Ereignis 'changed' bei neuen/geänderten Alarmen.
 */
export class MonitoringEngine extends EventEmitter {
  private rules: Rule[] = [];
  private states = new Map<string, StateEntry>();
  private openAlerts = new Map<string, AlertRow>();
  private samples = new Map<string, Sample[]>();
  private disks = new Map<string, { ts: number; disks: DiskSample[] }>();
  private lastDiskRun = new Map<string, number>();
  private offlineSince = new Map<string, number>();
  private timers: NodeJS.Timeout[] = [];
  private evaluating = false;
  private evalTimer: NodeJS.Timeout | null = null;

  constructor(
    private mesh: MeshClient,
    private notifier: Notifier,
    private opts: MonitoringOptions,
  ) {
    super();
  }

  // ---- Lebenszyklus -----------------------------------------------------------

  async start() {
    await this.seedDefaultRules();
    await this.reloadRules();
    await this.notifier.reload();

    for (const s of await db.select().from(schema.checkStates)) {
      this.states.set(key(s.nodeId, s.ruleId), {
        state: s.state,
        value: s.value,
        detail: s.detail,
        since: s.since.getTime(),
        updatedAt: s.updatedAt.getTime(),
      });
    }
    for (const a of await db.select().from(schema.alerts).where(ne(schema.alerts.status, 'resolved'))) {
      if (a.ruleId) this.openAlerts.set(key(a.nodeId, a.ruleId), a);
    }

    // Messwerte der letzten Stunde aus der DB, damit Zeitfenster nach einem Neustart weiterlaufen
    const since = new Date(Date.now() - 60 * 60_000);
    const recent = await db.select().from(schema.deviceMetrics).where(gte(schema.deviceMetrics.ts, since)).orderBy(schema.deviceMetrics.ts);
    for (const m of recent) {
      if (m.cpu != null || m.memory != null) this.pushSample(m.nodeId, { ts: m.ts.getTime(), cpu: m.cpu, memory: m.memory });
      if (m.disks) {
        this.disks.set(m.nodeId, { ts: m.ts.getTime(), disks: m.disks });
        this.lastDiskRun.set(m.nodeId, m.ts.getTime());
      }
    }

    this.mesh.on('devices', () => this.scheduleEvaluate());
    this.timers.push(setInterval(() => this.collectAll().catch((e) => this.opts.log('error', `Messung: ${e.message}`)), this.opts.intervalSec * 1000));
    this.timers.push(setInterval(() => this.scheduleEvaluate(), 30_000));
    this.timers.push(setInterval(() => this.cleanup().catch(() => {}), 60 * 60_000));
    setTimeout(() => this.collectAll().catch(() => {}), 5_000);
    this.opts.log('info', `[monitoring] gestartet: ${this.rules.length} Regeln, Messung alle ${this.opts.intervalSec}s`);
  }

  stop() {
    this.timers.forEach(clearInterval);
  }

  async reloadRules() {
    this.rules = await db.select().from(schema.monitorRules);
    this.scheduleEvaluate();
  }

  async reloadChannels() {
    await this.notifier.reload();
  }

  testChannel(channel: Parameters<Notifier['test']>[0]) {
    return this.notifier.test(channel);
  }

  /** Standardregeln für die ganze Service-Organisation, wenn noch keine Regeln existieren */
  private async seedDefaultRules() {
    const existing = await db.select({ id: schema.monitorRules.id }).from(schema.monitorRules).limit(1);
    if (existing.length) return;
    await db.insert(schema.monitorRules).values([
      { name: 'Agent offline', checkType: 'offline', warnThreshold: 5, failThreshold: 15, durationMinutes: 0 },
      { name: 'CPU-Auslastung', checkType: 'cpu', warnThreshold: 85, failThreshold: 95, durationMinutes: 10 },
      { name: 'Arbeitsspeicher', checkType: 'memory', warnThreshold: 85, failThreshold: 95, durationMinutes: 10 },
      { name: 'Laufwerksbelegung', checkType: 'disk', warnThreshold: 85, failThreshold: 95, durationMinutes: 0 },
    ]);
    this.opts.log('info', '[monitoring] Standardregeln angelegt');
  }

  // ---- Messwerte erfassen ---------------------------------------------------------

  private pushSample(nodeId: string, s: Sample) {
    const list = this.samples.get(nodeId) ?? [];
    list.push(s);
    const cutoff = Date.now() - 2 * 60 * 60_000; // 2 h im Speicher reichen für jedes Zeitfenster
    while (list.length && list[0]!.ts < cutoff) list.shift();
    this.samples.set(nodeId, list);
  }

  async collectAll() {
    if (!this.mesh.connected) return;
    const online = [...this.mesh.nodes.values()].filter(isAgentOnline);
    const rows: (typeof schema.deviceMetrics.$inferInsert)[] = [];
    // Begrenzte Parallelität, damit große Umgebungen MeshCentral nicht überfluten
    const queue = [...online];
    const worker = async () => {
      for (let node = queue.shift(); node; node = queue.shift()) {
        const row = await this.collectNode(node._id, false).catch(() => null);
        if (row) rows.push(row);
      }
    };
    await Promise.all(Array.from({ length: Math.min(10, queue.length) }, worker));
    if (rows.length) await db.insert(schema.deviceMetrics).values(rows);
    this.scheduleEvaluate();
  }

  /** Misst ein Gerät. Gibt die zu speichernde Zeile zurück (ohne zu speichern). */
  private async collectNode(nodeId: string, forceDisk: boolean) {
    const node = this.mesh.nodes.get(nodeId);
    if (!node || !isAgentOnline(node)) return null;
    const now = Date.now();
    const row: typeof schema.deviceMetrics.$inferInsert = { nodeId, ts: new Date(now) };

    try {
      const { cpu, memory } = await this.mesh.cpuInfo(nodeId);
      row.cpu = cpu;
      row.memory = memory;
      this.pushSample(nodeId, { ts: now, cpu, memory });
    } catch (err) {
      this.opts.log('warn', `[monitoring] cpuinfo ${node.name}: ${(err as Error).message}`);
    }

    const diskDue = forceDisk || now - (this.lastDiskRun.get(nodeId) ?? 0) >= this.opts.diskIntervalMin * 60_000;
    if (diskDue && this.rules.some((r) => r.enabled && r.checkType === 'disk')) {
      this.lastDiskRun.set(nodeId, now);
      try {
        const platform = platformOf(node);
        const { type, cmds } = diskCommand(platform);
        const disks = parseDiskOutput(platform, await this.mesh.runCommands(nodeId, type, cmds));
        row.disks = disks;
        this.disks.set(nodeId, { ts: now, disks });
      } catch (err) {
        this.opts.log('warn', `[monitoring] Laufwerke ${node.name}: ${(err as Error).message}`);
      }
    }
    return row;
  }

  /** Sofortmessung inkl. Laufwerken für ein Gerät ("Jetzt prüfen") */
  async checkNow(nodeId: string) {
    const row = await this.collectNode(nodeId, true);
    if (row) await db.insert(schema.deviceMetrics).values(row);
    await this.evaluate();
  }

  // ---- Auswertung ---------------------------------------------------------------------

  private scheduleEvaluate() {
    if (this.evalTimer) return;
    this.evalTimer = setTimeout(() => {
      this.evalTimer = null;
      this.evaluate().catch((e) => this.opts.log('error', `[monitoring] Auswertung: ${e.message}`));
    }, 1000);
  }

  /** Regeln, die für ein Gerät gelten (nach Kunde/Standort seiner Gerätegruppe) */
  private rulesFor(site: SiteRef | undefined) {
    return this.rules.filter(
      (r) =>
        r.enabled &&
        (r.siteId ? r.siteId === site?.id : r.customerId ? r.customerId === site?.customerId : true),
    );
  }

  async evaluate() {
    if (this.evaluating || !this.mesh.connected) return;
    this.evaluating = true;
    let changed = false;
    try {
      const sites = await loadSiteIndex();
      const now = Date.now();
      const activeKeys = new Set<string>();

      for (const node of this.mesh.nodes.values()) {
        const online = isAgentOnline(node);
        if (online) this.offlineSince.delete(node._id);
        else if (!this.offlineSince.has(node._id)) this.offlineSince.set(node._id, this.mesh.lastSeen.get(node._id) ?? now);

        const site = sites.get(node.meshid);
        for (const rule of this.rulesFor(site)) {
          const k = key(node._id, rule.id);
          activeKeys.add(k);
          const next = this.computeState(rule, node._id, online, now);
          if (await this.apply(rule, node._id, node.name, site, next, now)) changed = true;
        }
      }

      // Zustände/Alarme, deren Gerät oder Regel nicht mehr existiert bzw. nicht mehr gilt
      for (const k of [...this.states.keys()]) {
        if (activeKeys.has(k)) continue;
        const [nodeId, ruleId] = k.split('|') as [string, string];
        this.states.delete(k);
        await db.delete(schema.checkStates).where(and(eq(schema.checkStates.nodeId, nodeId), eq(schema.checkStates.ruleId, ruleId)));
        if (await this.resolveAlert(k, null, 'Prüfung entfällt (Gerät oder Regel entfernt)', false)) changed = true;
      }
      for (const k of [...this.openAlerts.keys()]) {
        if (!activeKeys.has(k) && (await this.resolveAlert(k, null, 'Prüfung entfällt', false))) changed = true;
      }
    } finally {
      this.evaluating = false;
    }
    if (changed) this.emit('changed');
  }

  private computeState(rule: Rule, nodeId: string, online: boolean, now: number): Omit<StateEntry, 'since' | 'updatedAt'> {
    const warn = rule.warnThreshold;
    const fail = rule.failThreshold;
    const level = (v: number): CheckStateValue => (fail != null && v >= fail ? 'failed' : warn != null && v >= warn ? 'warning' : 'ok');

    if (rule.checkType === 'offline') {
      if (online) return { state: 'ok', value: 0, detail: 'Agent verbunden' };
      const minutes = (now - (this.offlineSince.get(nodeId) ?? now)) / 60_000;
      return { state: level(minutes), value: Math.floor(minutes), detail: `Agent seit ${Math.floor(minutes)} min nicht verbunden` };
    }

    if (!online) return { state: 'nodata', value: null, detail: 'Gerät offline' };

    if (rule.checkType === 'disk') {
      const d = this.disks.get(nodeId);
      if (!d || now - d.ts > 3 * this.opts.diskIntervalMin * 60_000) return { state: 'nodata', value: null, detail: 'Noch keine Laufwerksdaten' };
      if (!d.disks.length) return { state: 'nodata', value: null, detail: 'Keine lokalen Laufwerke gefunden' };
      const worst = d.disks.reduce((a, b) => (usedPercent(b) > usedPercent(a) ? b : a));
      const used = usedPercent(worst);
      return { state: level(used), value: used, detail: `${worst.name} ${pct(used)} belegt, ${gb(worst.free)} frei` };
    }

    // cpu / memory: Schwelle muss über das ganze Zeitfenster überschritten sein
    const field = rule.checkType as 'cpu' | 'memory';
    const list = (this.samples.get(nodeId) ?? []).filter((s) => s[field] != null);
    const latest = list.at(-1);
    if (!latest || now - latest.ts > 3 * this.opts.intervalSec * 1000) {
      return { state: 'nodata', value: null, detail: field === 'cpu' ? 'Agent liefert keine CPU-Werte' : 'Keine Messwerte' };
    }
    const current = latest[field]!;
    const windowMs = rule.durationMinutes * 60_000;
    const window = list.filter((s) => s.ts >= now - windowMs);
    const covered = windowMs === 0 || (window.length > 0 && window[0]!.ts <= now - windowMs + this.opts.intervalSec * 1500);
    const sustained = window.length ? Math.min(...window.map((s) => s[field]!)) : current;
    const label = field === 'cpu' ? 'CPU' : 'RAM';

    let state = covered ? level(sustained) : 'ok';
    // Hysterese: ein bestehender Alarm bleibt, solange der aktuelle Wert noch über der Warnschwelle liegt
    const prev = this.states.get(key(nodeId, rule.id))?.state;
    if (state === 'ok' && (prev === 'warning' || prev === 'failed') && current >= (warn ?? fail ?? 100)) state = prev;
    return { state, value: current, detail: `${label} aktuell ${pct(current)}${rule.durationMinutes ? `, Minimum der letzten ${rule.durationMinutes} min ${pct(sustained)}` : ''}` };
  }

  private alertMessage(rule: Rule, state: 'warning' | 'failed', detail: string | null) {
    const t = state === 'failed' ? rule.failThreshold : rule.warnThreshold;
    const what: Record<CheckType, string> = {
      offline: `Agent länger als ${t} min offline`,
      cpu: `CPU-Auslastung über ${t} %${rule.durationMinutes ? ` seit ${rule.durationMinutes} min` : ''}`,
      memory: `Arbeitsspeicher über ${t} %${rule.durationMinutes ? ` seit ${rule.durationMinutes} min` : ''}`,
      disk: `Laufwerk über ${t} % belegt`,
    };
    return detail ? `${what[rule.checkType]} (${detail})` : what[rule.checkType];
  }

  /** Neuen Zustand übernehmen und Alarme anlegen/ändern/schließen. Liefert true bei Alarmänderungen. */
  private async apply(rule: Rule, nodeId: string, deviceName: string, site: SiteRef | undefined, next: Omit<StateEntry, 'since' | 'updatedAt'>, now: number) {
    const k = key(nodeId, rule.id);
    const prev = this.states.get(k);
    const stateChanged = !prev || prev.state !== next.state;
    const entry: StateEntry = { ...next, since: stateChanged ? now : prev!.since, updatedAt: now };
    this.states.set(k, entry);

    if (stateChanged) {
      await db
        .insert(schema.checkStates)
        .values({ nodeId, ruleId: rule.id, state: entry.state, value: entry.value, detail: entry.detail, since: new Date(entry.since), updatedAt: new Date(now) })
        .onConflictDoUpdate({
          target: [schema.checkStates.nodeId, schema.checkStates.ruleId],
          set: { state: entry.state, value: entry.value, detail: entry.detail, since: new Date(entry.since), updatedAt: new Date(now) },
        });
    }

    if (next.state === 'nodata') return false;
    const open = this.openAlerts.get(k);
    const notifyBase = {
      deviceName,
      deviceId: shortId(nodeId),
      customerName: site?.customerName ?? null,
      siteName: site?.name ?? null,
      ruleName: rule.name,
    };

    if (next.state === 'ok') {
      return open ? this.resolveAlert(k, rule, 'Wert wieder im Normalbereich', rule.notify, notifyBase) : false;
    }

    const message = this.alertMessage(rule, next.state, next.detail);
    if (!open) {
      const [row] = await db
        .insert(schema.alerts)
        .values({ nodeId, deviceName, ruleId: rule.id, ruleName: rule.name, checkType: rule.checkType, severity: next.state, message, value: next.value })
        .returning();
      this.openAlerts.set(k, row!);
      if (rule.notify) void this.notifier.notify({ ...notifyBase, kind: 'new', severity: next.state, message, startedAt: row!.startedAt });
      return true;
    }

    if (open.severity !== next.state) {
      const escalated = next.state === 'failed';
      const [row] = await db
        .update(schema.alerts)
        .set({
          severity: next.state,
          message,
          value: next.value,
          updatedAt: new Date(now),
          // Verschärfung macht einen bestätigten Alarm wieder aktiv
          ...(escalated ? { status: 'active' as const, acknowledgedAt: null, acknowledgedBy: null } : {}),
        })
        .where(eq(schema.alerts.id, open.id))
        .returning();
      this.openAlerts.set(k, row!);
      if (escalated && rule.notify) void this.notifier.notify({ ...notifyBase, kind: 'escalated', severity: 'failed', message, startedAt: row!.startedAt });
      return true;
    }
    return false;
  }

  private async resolveAlert(
    k: string,
    rule: Rule | null,
    reason: string,
    notify: boolean,
    notifyBase?: Omit<Parameters<Notifier['notify']>[0], 'kind' | 'severity' | 'message' | 'startedAt'>,
  ) {
    const open = this.openAlerts.get(k);
    if (!open) return false;
    this.openAlerts.delete(k);
    await db
      .update(schema.alerts)
      .set({ status: 'resolved', resolvedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.alerts.id, open.id));
    if (notify && rule && notifyBase) {
      void this.notifier.notify({ ...notifyBase, kind: 'resolved', severity: open.severity, message: `${reason}: ${open.message}`, startedAt: open.startedAt });
    }
    return true;
  }

  async acknowledge(alertId: string, by: string) {
    const [row] = await db
      .update(schema.alerts)
      .set({ status: 'acknowledged', acknowledgedBy: by, acknowledgedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(schema.alerts.id, alertId), eq(schema.alerts.status, 'active')))
      .returning();
    if (row?.ruleId) this.openAlerts.set(key(row.nodeId, row.ruleId), row);
    if (row) this.emit('changed');
    return row ?? null;
  }

  private async cleanup() {
    const cutoff = new Date(Date.now() - this.opts.retentionDays * 24 * 60 * 60_000);
    await db.delete(schema.deviceMetrics).where(lt(schema.deviceMetrics.ts, cutoff));
    // Behobene Alarme 90 Tage aufheben
    await db.delete(schema.alerts).where(and(eq(schema.alerts.status, 'resolved'), lt(schema.alerts.resolvedAt, new Date(Date.now() - 90 * 86_400_000))));
  }

  // ---- Abfragen für API ------------------------------------------------------------

  /** Schlechtester Zustand offener Alarme je Gerät */
  healthOf(nodeId: string): { health: DeviceHealth; alerts: number } {
    let health: DeviceHealth = 'ok';
    let count = 0;
    for (const a of this.openAlerts.values()) {
      if (a.nodeId !== nodeId) continue;
      count++;
      if (a.severity === 'failed') health = 'failed';
      else if (health === 'ok') health = 'warning';
    }
    return { health, alerts: count };
  }

  checksFor(nodeId: string, site: SiteRef | undefined) {
    return this.rulesFor(site).map((rule) => {
      const st = this.states.get(key(nodeId, rule.id));
      return {
        ruleId: rule.id,
        name: rule.name,
        checkType: rule.checkType,
        warnThreshold: rule.warnThreshold,
        failThreshold: rule.failThreshold,
        durationMinutes: rule.durationMinutes,
        state: st?.state ?? 'nodata',
        value: st?.value ?? null,
        detail: st?.detail ?? 'Noch nicht geprüft',
        since: st?.since ?? null,
        updatedAt: st?.updatedAt ?? null,
      };
    });
  }

  latestDisks(nodeId: string) {
    return this.disks.get(nodeId) ?? null;
  }

  async metricsFor(nodeId: string, hours: number) {
    const since = new Date(Date.now() - hours * 3_600_000);
    // Bei langen Zeiträumen auf 5-Minuten-Mittelwerte verdichten
    const bucket = hours > 6 ? 300 : 0;
    if (!bucket) {
      const rows = await db
        .select({ ts: schema.deviceMetrics.ts, cpu: schema.deviceMetrics.cpu, memory: schema.deviceMetrics.memory })
        .from(schema.deviceMetrics)
        .where(and(eq(schema.deviceMetrics.nodeId, nodeId), gte(schema.deviceMetrics.ts, since)))
        .orderBy(schema.deviceMetrics.ts);
      return rows.filter((r) => r.cpu != null || r.memory != null).map((r) => ({ ts: r.ts.getTime(), cpu: r.cpu, memory: r.memory }));
    }
    const rows = await db.execute<{ ts: string; cpu: number | null; memory: number | null }>(sql`
      SELECT to_timestamp(floor(extract(epoch FROM ts) / ${bucket}) * ${bucket}) AS ts,
             avg(cpu)::real AS cpu, avg(memory)::real AS memory
      FROM device_metrics
      WHERE node_id = ${nodeId} AND ts >= ${since} AND (cpu IS NOT NULL OR memory IS NOT NULL)
      GROUP BY 1 ORDER BY 1`);
    return rows.rows.map((r) => ({ ts: new Date(r.ts).getTime(), cpu: r.cpu, memory: r.memory }));
  }
}
