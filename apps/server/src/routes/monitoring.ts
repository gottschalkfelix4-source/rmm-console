import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, gte, inArray, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../db/index.js';
import { CHECK_TYPES } from '../db/schema.js';
import { env } from '../env.js';
import { loadSiteIndex, nodeIdFromShort, shortId } from '../services/devices.js';

const ruleBody = z
  .object({
    name: z.string().trim().min(1).max(100),
    checkType: z.enum(CHECK_TYPES),
    enabled: z.boolean().default(true),
    customerId: z.string().uuid().nullable().default(null),
    siteId: z.string().uuid().nullable().default(null),
    warnThreshold: z.number().min(0).nullable().default(null),
    failThreshold: z.number().min(0).nullable().default(null),
    durationMinutes: z.number().int().min(0).max(1440).default(5),
    notify: z.boolean().default(true),
  })
  .refine((r) => r.warnThreshold != null || r.failThreshold != null, 'Mindestens ein Schwellwert ist nötig')
  .refine((r) => r.warnThreshold == null || r.failThreshold == null || r.warnThreshold <= r.failThreshold, 'Warnschwelle muss unter der Fehlerschwelle liegen')
  .refine((r) => r.checkType === 'offline' || ((r.warnThreshold ?? 0) <= 100 && (r.failThreshold ?? 0) <= 100), 'Prozentwerte dürfen 100 nicht überschreiten');

const channelBody = z.object({
  name: z.string().trim().min(1).max(100),
  type: z.enum(['webhook', 'email']),
  target: z.string().trim().min(3).max(2000),
  minSeverity: z.enum(['warning', 'failed']).default('failed'),
  notifyResolved: z.boolean().default(true),
  enabled: z.boolean().default(true),
}).refine(
  (c) => (c.type === 'webhook' ? /^https?:\/\//.test(c.target) : c.target.split(',').every((e) => /^[^@\s]+@[^@\s]+$/.test(e.trim()))),
  'Ungültige Webhook-URL bzw. E-Mail-Adresse(n)',
);

const alertsQuery = z.object({
  status: z.enum(['open', 'resolved', 'all']).default('open'),
  customerId: z.string().uuid().optional(),
  siteId: z.string().uuid().optional(),
  scope: z.enum(['unassigned']).optional(),
  device: z.string().optional(),
  days: z.coerce.number().min(1).max(90).default(7),
});

const notFound = (what: string) => Object.assign(new Error(`${what} nicht gefunden`), { statusCode: 404 });

export const monitoringRoutes: FastifyPluginAsync = async (app) => {
  const mesh = app.mesh;
  const monitoring = app.monitoring;

  // ---- Regeln ---------------------------------------------------------------------

  app.get('/monitoring/rules', async () => {
    const rules = await db.select().from(schema.monitorRules).orderBy(schema.monitorRules.checkType, schema.monitorRules.name);
    return { rules };
  });

  app.post('/monitoring/rules', async (req, reply) => {
    const body = ruleBody.parse(req.body);
    const [row] = await db.insert(schema.monitorRules).values(body).returning();
    await monitoring.reloadRules();
    return reply.code(201).send(row);
  });

  app.put<{ Params: { id: string } }>('/monitoring/rules/:id', async (req) => {
    const body = ruleBody.parse(req.body);
    const [row] = await db.update(schema.monitorRules).set(body).where(eq(schema.monitorRules.id, req.params.id)).returning();
    if (!row) throw notFound('Regel');
    await monitoring.reloadRules();
    return row;
  });

  app.delete<{ Params: { id: string } }>('/monitoring/rules/:id', async (req) => {
    await db.delete(schema.monitorRules).where(eq(schema.monitorRules.id, req.params.id));
    await monitoring.reloadRules();
    return { ok: true };
  });

  // ---- Benachrichtigungskanäle ---------------------------------------------------------

  app.get('/monitoring/channels', async () => ({
    channels: await db.select().from(schema.notificationChannels).orderBy(schema.notificationChannels.name),
    emailConfigured: !!env.SMTP_HOST,
  }));

  app.post('/monitoring/channels', async (req, reply) => {
    const [row] = await db.insert(schema.notificationChannels).values(channelBody.parse(req.body)).returning();
    await monitoring.reloadChannels();
    return reply.code(201).send(row);
  });

  app.put<{ Params: { id: string } }>('/monitoring/channels/:id', async (req) => {
    const [row] = await db
      .update(schema.notificationChannels)
      .set(channelBody.parse(req.body))
      .where(eq(schema.notificationChannels.id, req.params.id))
      .returning();
    if (!row) throw notFound('Kanal');
    await monitoring.reloadChannels();
    return row;
  });

  app.delete<{ Params: { id: string } }>('/monitoring/channels/:id', async (req) => {
    await db.delete(schema.notificationChannels).where(eq(schema.notificationChannels.id, req.params.id));
    await monitoring.reloadChannels();
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/monitoring/channels/:id/test', async (req, reply) => {
    const [channel] = await db.select().from(schema.notificationChannels).where(eq(schema.notificationChannels.id, req.params.id));
    if (!channel) throw notFound('Kanal');
    try {
      await monitoring.testChannel(channel);
    } catch (err) {
      return reply.code(502).send({ error: `Senden fehlgeschlagen: ${(err as Error).message}` });
    }
    return { ok: true };
  });

  // ---- Alarme ---------------------------------------------------------------------------

  app.get('/alerts', async (req) => {
    const q = alertsQuery.parse(req.query);
    const since = new Date(Date.now() - q.days * 86_400_000);
    const statusFilter =
      q.status === 'open'
        ? ne(schema.alerts.status, 'resolved')
        : q.status === 'resolved'
          ? and(eq(schema.alerts.status, 'resolved'), gte(schema.alerts.resolvedAt, since))
          : or(ne(schema.alerts.status, 'resolved'), gte(schema.alerts.resolvedAt, since));
    const filters = [statusFilter];
    if (q.device) filters.push(eq(schema.alerts.nodeId, nodeIdFromShort(q.device)));

    const rows = await db.select().from(schema.alerts).where(and(...filters)).orderBy(desc(schema.alerts.startedAt)).limit(500);
    const sites = await loadSiteIndex();

    const list = rows
      .map((a) => {
        const node = mesh.nodes.get(a.nodeId);
        const site = node ? sites.get(node.meshid) : undefined;
        return {
          ...a,
          deviceId: shortId(a.nodeId),
          deviceName: node?.name ?? a.deviceName,
          deviceExists: !!node,
          customer: site ? { id: site.customerId, name: site.customerName } : null,
          site: site ? { id: site.id, name: site.name } : null,
        };
      })
      .filter((a) => {
        if (q.scope === 'unassigned') return !a.site;
        if (q.siteId) return a.site?.id === q.siteId;
        if (q.customerId) return a.customer?.id === q.customerId;
        return true;
      });
    return { alerts: list };
  });

  app.post<{ Params: { id: string } }>('/alerts/:id/acknowledge', async (req, reply) => {
    const row = await monitoring.acknowledge(req.params.id, req.user.name);
    if (!row) return reply.code(409).send({ error: 'Alarm ist nicht (mehr) aktiv' });
    return row;
  });

  app.post('/alerts/acknowledge', async (req) => {
    const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).parse(req.body);
    const open = await db.select({ id: schema.alerts.id }).from(schema.alerts).where(and(inArray(schema.alerts.id, ids), eq(schema.alerts.status, 'active')));
    for (const a of open) await monitoring.acknowledge(a.id, req.user.name);
    return { acknowledged: open.length };
  });

  // ---- Geräteansicht -------------------------------------------------------------------

  const getNode = (id: string) => {
    const node = mesh.nodes.get(nodeIdFromShort(id));
    if (!node) throw notFound('Gerät');
    return node;
  };

  app.get<{ Params: { id: string } }>('/devices/:id/monitoring', async (req) => {
    const node = getNode(req.params.id);
    const sites = await loadSiteIndex();
    const disks = monitoring.latestDisks(node._id);
    return {
      checks: monitoring.checksFor(node._id, sites.get(node.meshid)),
      disks: disks ? { ts: disks.ts, list: disks.disks } : null,
      ...monitoring.healthOf(node._id),
    };
  });

  app.get<{ Params: { id: string }; Querystring: { hours?: string } }>('/devices/:id/metrics', async (req) => {
    const node = getNode(req.params.id);
    const hours = Math.min(Math.max(Number(req.query.hours) || 24, 1), 24 * 7);
    return { hours, points: await monitoring.metricsFor(node._id, hours) };
  });

  app.post<{ Params: { id: string } }>('/devices/:id/check-now', async (req) => {
    const node = getNode(req.params.id);
    await monitoring.checkNow(node._id);
    return { ok: true };
  });
};
