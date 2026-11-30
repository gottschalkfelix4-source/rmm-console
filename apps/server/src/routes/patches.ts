import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, gte, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../db/index.js';
import { PATCH_CATEGORIES } from '../db/schema.js';
import { isAgentOnline } from '../mesh/client.js';
import type { MeshNode } from '../mesh/types.js';
import { PatchEngine, type DevicePatch, type Policy } from '../patches/engine.js';
import { loadSiteIndex, nodeIdFromShort, shortId, type SiteRef } from '../services/devices.js';

const scopeQuery = z.object({
  customerId: z.string().uuid().optional(),
  siteId: z.string().uuid().optional(),
  scope: z.enum(['unassigned']).optional(),
});

const policyBody = z
  .object({
    name: z.string().trim().min(1).max(100),
    enabled: z.boolean().default(true),
    customerId: z.string().uuid().nullable().default(null),
    siteId: z.string().uuid().nullable().default(null),
    autoApprove: z.array(z.enum(PATCH_CATEGORIES)).default([]),
    scanIntervalHours: z.number().int().min(1).max(168).default(12),
    installDays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    installTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Uhrzeit im Format HH:MM').default('03:00'),
    windowHours: z.number().int().min(1).max(24).default(3),
    rebootMode: z.enum(['never', 'if-required']).default('if-required'),
  })
  .transform((p) => ({ ...p, installDays: [...new Set(p.installDays)].sort() }));

const jobBody = z.object({
  kind: z.enum(['scan', 'install']),
  deviceIds: z.array(z.string().min(1)).min(1).max(1000),
  /** Nur diese Patches installieren (sonst alle genehmigten) */
  keys: z.array(z.string().min(1)).max(1000).optional(),
  reboot: z.boolean().default(false),
});

const notFound = (what: string) => Object.assign(new Error(`${what} nicht gefunden`), { statusCode: 404 });

type ScopeQ = z.infer<typeof scopeQuery>;

function inScope(site: SiteRef | undefined, q: ScopeQ) {
  if (q.scope === 'unassigned') return !site;
  if (q.siteId) return site?.id === q.siteId;
  if (q.customerId) return site?.customerId === q.customerId;
  return true;
}

export const patchRoutes: FastifyPluginAsync = async (app) => {
  const mesh = app.mesh;
  const patches = app.patches;

  const nodesInScope = (q: ScopeQ, sites: Map<string, SiteRef>) =>
    [...mesh.nodes.values()].filter((n) => inScope(sites.get(n.meshid), q));

  const missingByNode = async (nodeIds: string[]) => {
    const map = new Map<string, DevicePatch[]>();
    if (!nodeIds.length) return map;
    const rows = await db
      .select()
      .from(schema.devicePatches)
      .where(and(eq(schema.devicePatches.status, 'missing'), inArray(schema.devicePatches.nodeId, nodeIds)));
    for (const r of rows) {
      if (!map.has(r.nodeId)) map.set(r.nodeId, []);
      map.get(r.nodeId)!.push(r);
    }
    return map;
  };

  const policyRef = (p: Policy | null) => (p ? { id: p.id, name: p.name } : null);

  const jobDto = (j: typeof schema.patchJobs.$inferSelect) => ({
    ...j,
    deviceId: shortId(j.nodeId),
    deviceName: mesh.nodes.get(j.nodeId)?.name ?? j.deviceName,
  });

  function deviceSummary(node: MeshNode, site: SiteRef | undefined, missing: DevicePatch[]) {
    const policy = patches.policyFor(site);
    const withApproval = missing.map((p) => ({ ...p, approval: patches.approvalOf(p.patchKey, p.category, policy) }));
    const st = patches.stateOf(node._id);
    const active = patches.activeJobs(node._id)[0];
    const next = policy ? PatchEngine.nextWindow(policy) : null;
    return {
      id: shortId(node._id),
      name: node.name,
      os: node.osdesc ?? null,
      online: isAgentOnline(node),
      customer: site ? { id: site.customerId, name: site.customerName } : null,
      site: site ? { id: site.id, name: site.name } : null,
      manager: st?.manager ?? null,
      status: patches.statusOf(node, withApproval),
      missing: withApproval.filter((p) => p.approval.state !== 'declined').length,
      approved: withApproval.filter((p) => p.approval.state === 'approved').length,
      pending: withApproval.filter((p) => p.approval.state === 'pending').length,
      declined: withApproval.filter((p) => p.approval.state === 'declined').length,
      security: withApproval.filter((p) => p.approval.state !== 'declined' && (p.category === 'security' || p.category === 'critical')).length,
      failed: withApproval.filter((p) => p.lastError).length,
      rebootRequired: st?.rebootRequired ?? false,
      lastScanAt: st?.lastScanAt ?? null,
      lastScanError: st?.lastErrorAt && (!st.lastScanAt || st.lastErrorAt > st.lastScanAt) ? st.lastScanError : null,
      lastInstallAt: st?.lastInstallAt ?? null,
      policy: policyRef(policy),
      nextWindow: next,
      activeJob: active ? { id: active.id, kind: active.kind, status: active.status } : null,
    };
  }

  // ---- Übersicht -----------------------------------------------------------------

  app.get('/patches/overview', async (req) => {
    const q = scopeQuery.parse(req.query);
    const sites = await loadSiteIndex();
    const nodes = nodesInScope(q, sites);
    const missing = await missingByNode(nodes.map((n) => n._id));
    const devices = nodes
      .map((n) => deviceSummary(n, sites.get(n.meshid), missing.get(n._id) ?? []))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { devices };
  });

  /** Alle Patches im Arbeitsbereich, zusammengefasst über die Geräte */
  app.get('/patches/catalog', async (req) => {
    const q = scopeQuery.extend({ status: z.enum(['missing', 'installed']).default('missing') }).parse(req.query);
    const sites = await loadSiteIndex();
    const nodes = new Map(nodesInScope(q, sites).map((n) => [n._id, n]));
    if (!nodes.size) return { patches: [] };
    const since = new Date(Date.now() - 30 * 86_400_000);
    const rows = await db
      .select()
      .from(schema.devicePatches)
      .where(
        and(
          inArray(schema.devicePatches.nodeId, [...nodes.keys()]),
          q.status === 'missing'
            ? eq(schema.devicePatches.status, 'missing')
            : and(eq(schema.devicePatches.status, 'installed'), gte(schema.devicePatches.installedAt, since)),
        ),
      );

    const agg = new Map<string, any>();
    for (const r of rows) {
      const node = nodes.get(r.nodeId)!;
      const policy = patches.policyFor(sites.get(node.meshid));
      const approval = patches.approvalOf(r.patchKey, r.category, policy);
      let a = agg.get(r.patchKey);
      if (!a) {
        const manual = patches.manualApproval(r.patchKey);
        a = {
          key: r.patchKey,
          title: r.title,
          kb: r.kb,
          category: r.category,
          severity: r.severity,
          version: r.version,
          manager: r.patchKey.split(':')[0],
          releasedAt: r.releasedAt,
          sizeBytes: r.sizeBytes,
          devices: 0,
          approvedDevices: 0,
          failedDevices: 0,
          lastInstalledAt: null as Date | null,
          manual: manual ? { state: manual.state, by: manual.decidedBy, at: manual.decidedAt } : null,
        };
        agg.set(r.patchKey, a);
      }
      a.devices++;
      if (approval.state === 'approved') a.approvedDevices++;
      if (r.lastError) a.failedDevices++;
      if (r.installedAt && (!a.lastInstalledAt || r.installedAt > a.lastInstalledAt)) a.lastInstalledAt = r.installedAt;
    }
    return { patches: [...agg.values()] };
  });

  /** Geräte, denen ein bestimmter Patch fehlt */
  app.get<{ Querystring: { key?: string } }>('/patches/catalog/devices', async (req) => {
    const q = scopeQuery.parse(req.query);
    const key = String(req.query.key ?? '');
    const sites = await loadSiteIndex();
    const rows = await db.select().from(schema.devicePatches).where(eq(schema.devicePatches.patchKey, key));
    return {
      devices: rows
        .map((r) => ({ r, node: mesh.nodes.get(r.nodeId) }))
        .filter(({ node }) => node && inScope(sites.get(node.meshid), q))
        .map(({ r, node }) => {
          const site = sites.get(node!.meshid);
          return {
            id: shortId(r.nodeId),
            name: node!.name,
            online: isAgentOnline(node!),
            customer: site ? site.customerName : null,
            site: site ? site.name : null,
            status: r.status,
            installedAt: r.installedAt,
            lastError: r.lastError,
            approval: patches.approvalOf(r.patchKey, r.category, patches.policyFor(site)),
          };
        }),
    };
  });

  app.post('/patches/approvals', async (req) => {
    const body = z
      .object({ keys: z.array(z.string().min(1)).min(1).max(2000), state: z.enum(['approved', 'declined']).nullable() })
      .parse(req.body);
    await patches.setApproval(body.keys, body.state, req.user.name);
    return { ok: true };
  });

  // ---- Richtlinien ------------------------------------------------------------------

  app.get('/patches/policies', async () => {
    const policies = await db.select().from(schema.patchPolicies).orderBy(schema.patchPolicies.createdAt);
    return { policies: policies.map((p) => ({ ...p, nextWindow: p.enabled ? PatchEngine.nextWindow(p) : null })) };
  });

  app.post('/patches/policies', async (req, reply) => {
    const [row] = await db.insert(schema.patchPolicies).values(policyBody.parse(req.body)).returning();
    await patches.reloadPolicies();
    return reply.code(201).send(row);
  });

  app.put<{ Params: { id: string } }>('/patches/policies/:id', async (req) => {
    const [row] = await db.update(schema.patchPolicies).set(policyBody.parse(req.body)).where(eq(schema.patchPolicies.id, req.params.id)).returning();
    if (!row) throw notFound('Richtlinie');
    await patches.reloadPolicies();
    return row;
  });

  app.delete<{ Params: { id: string } }>('/patches/policies/:id', async (req) => {
    await db.delete(schema.patchPolicies).where(eq(schema.patchPolicies.id, req.params.id));
    await patches.reloadPolicies();
    return { ok: true };
  });

  // ---- Aufträge --------------------------------------------------------------------

  app.get('/patches/jobs', async (req) => {
    const q = scopeQuery.extend({ limit: z.coerce.number().int().min(1).max(500).default(200) }).parse(req.query);
    const sites = await loadSiteIndex();
    const rows = await db.select().from(schema.patchJobs).orderBy(desc(schema.patchJobs.createdAt)).limit(2000);
    const list = rows.filter((j) => {
      const node = mesh.nodes.get(j.nodeId);
      return inScope(node ? sites.get(node.meshid) : undefined, q) && (node || !q.siteId);
    });
    return { jobs: list.slice(0, q.limit).map(jobDto) };
  });

  app.post('/patches/jobs', async (req, reply) => {
    const body = jobBody.parse(req.body);
    const created = [];
    const skipped: { id: string; reason: string }[] = [];
    for (const id of body.deviceIds) {
      const node = mesh.nodes.get(nodeIdFromShort(id));
      if (!node) {
        skipped.push({ id, reason: 'Gerät nicht gefunden' });
        continue;
      }
      try {
        created.push(
          await patches.enqueue(node, body.kind, 'manual', {
            onlyKeys: body.kind === 'install' ? (body.keys ?? null) : null,
            reboot: body.reboot,
            requestedBy: req.user.name,
          }),
        );
      } catch (err) {
        skipped.push({ id, reason: (err as Error).message });
      }
    }
    if (!created.length && skipped.length) return reply.code(409).send({ error: skipped[0]!.reason, skipped });
    return { jobs: created.map(jobDto), skipped };
  });

  /** Ausgewählte Patches auf allen Geräten im Arbeitsbereich installieren, denen sie fehlen */
  app.post('/patches/install-patches', async (req, reply) => {
    const body = scopeQuery
      .extend({ keys: z.array(z.string().min(1)).min(1).max(1000), reboot: z.boolean().default(false) })
      .parse(req.body);
    const sites = await loadSiteIndex();
    const rows = await db
      .select({ nodeId: schema.devicePatches.nodeId, key: schema.devicePatches.patchKey })
      .from(schema.devicePatches)
      .where(and(eq(schema.devicePatches.status, 'missing'), inArray(schema.devicePatches.patchKey, body.keys)));
    const byNode = new Map<string, string[]>();
    for (const r of rows) {
      const node = mesh.nodes.get(r.nodeId);
      if (!node || !inScope(sites.get(node.meshid), body)) continue;
      byNode.set(r.nodeId, [...(byNode.get(r.nodeId) ?? []), r.key]);
    }
    if (!byNode.size) return reply.code(409).send({ error: 'Keinem Gerät im Arbeitsbereich fehlen die ausgewählten Patches' });
    const created = [];
    const skipped: { id: string; reason: string }[] = [];
    for (const [nodeId, keys] of byNode) {
      try {
        created.push(await patches.enqueue(mesh.nodes.get(nodeId)!, 'install', 'manual', { onlyKeys: keys, reboot: body.reboot, requestedBy: req.user.name }));
      } catch (err) {
        skipped.push({ id: shortId(nodeId), reason: (err as Error).message });
      }
    }
    return { jobs: created.map(jobDto), skipped };
  });

  // ---- Geräteansicht --------------------------------------------------------------

  app.get<{ Params: { id: string } }>('/devices/:id/patches', async (req) => {
    const node = mesh.nodes.get(nodeIdFromShort(req.params.id));
    if (!node) throw notFound('Gerät');
    const sites = await loadSiteIndex();
    const site = sites.get(node.meshid);
    const policy = patches.policyFor(site);
    const since = new Date(Date.now() - 90 * 86_400_000);
    const rows = await db
      .select()
      .from(schema.devicePatches)
      .where(
        and(
          eq(schema.devicePatches.nodeId, node._id),
          or(eq(schema.devicePatches.status, 'missing'), gte(schema.devicePatches.installedAt, since)),
        ),
      );
    const jobs = await db
      .select()
      .from(schema.patchJobs)
      .where(eq(schema.patchJobs.nodeId, node._id))
      .orderBy(desc(schema.patchJobs.createdAt))
      .limit(25);
    const missing = rows.filter((r) => r.status === 'missing');
    return {
      summary: deviceSummary(node, site, missing),
      policy,
      patches: rows.map((r) => ({
        key: r.patchKey,
        title: r.title,
        kb: r.kb,
        category: r.category,
        severity: r.severity,
        version: r.version,
        fromVersion: r.fromVersion,
        sizeBytes: r.sizeBytes,
        releasedAt: r.releasedAt,
        status: r.status,
        firstSeenAt: r.firstSeenAt,
        installedAt: r.installedAt,
        lastError: r.lastError,
        approval: patches.approvalOf(r.patchKey, r.category, policy),
      })),
      jobs: jobs.map(jobDto),
    };
  });
};
