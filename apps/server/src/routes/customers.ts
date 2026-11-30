import https from 'node:https';
import type { FastifyPluginAsync } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../db/index.js';
import { isAgentOnline, NOT_CONNECTED } from '../mesh/client.js';
import { env } from '../env.js';
import { shortId } from '../services/devices.js';

const customerBody = z.object({ name: z.string().trim().min(1).max(100), notes: z.string().max(2000).optional() });
const siteBody = z.object({
  name: z.string().trim().min(1).max(100),
  /** Optional: vorhandene MeshCentral-Gerätegruppe übernehmen statt neue anzulegen */
  meshId: z.string().optional(),
});

export const customerRoutes: FastifyPluginAsync = async (app) => {
  const mesh = app.mesh;

  /** Gerätezahlen je Gerätegruppe (gesamt / online) */
  function countsByGroup() {
    const counts = new Map<string, { total: number; online: number }>();
    for (const n of mesh.nodes.values()) {
      const c = counts.get(n.meshid) ?? { total: 0, online: 0 };
      c.total++;
      if (isAgentOnline(n)) c.online++;
      counts.set(n.meshid, c);
    }
    return counts;
  }

  /** Baum Service-Organisation → Kunden → Standorte inkl. Gerätezahlen, für die Scope-Navigation. */
  app.get('/tree', async () => {
    const customers = await db.select().from(schema.customers).orderBy(asc(schema.customers.name));
    const sites = await db.select().from(schema.sites).orderBy(asc(schema.sites.name));
    const counts = countsByGroup();
    const mapped = new Set(sites.map((s) => s.meshId));

    const tree = customers.map((c) => {
      const cs = sites
        .filter((s) => s.customerId === c.id)
        .map((s) => ({ id: s.id, name: s.name, ...(counts.get(s.meshId) ?? { total: 0, online: 0 }) }));
      return {
        id: c.id,
        name: c.name,
        notes: c.notes,
        total: cs.reduce((a, s) => a + s.total, 0),
        online: cs.reduce((a, s) => a + s.online, 0),
        sites: cs,
      };
    });

    // MeshCentral-Gruppen, die noch keinem Standort zugeordnet sind
    const unassigned = [...mesh.groups.values()]
      .filter((g) => g.mtype === 2 && !mapped.has(g._id))
      .map((g) => ({ meshId: g._id, name: g.name, ...(counts.get(g._id) ?? { total: 0, online: 0 }) }));

    return { customers: tree, unassigned };
  });

  app.post('/customers', async (req, reply) => {
    const body = customerBody.parse(req.body);
    const [row] = await db.insert(schema.customers).values(body).returning();
    return reply.code(201).send(row);
  });

  app.patch<{ Params: { id: string } }>('/customers/:id', async (req) => {
    const body = customerBody.partial().parse(req.body);
    const [row] = await db.update(schema.customers).set(body).where(eq(schema.customers.id, req.params.id)).returning();
    if (!row) throw Object.assign(new Error('Kunde nicht gefunden'), { statusCode: 404 });
    return row;
  });

  app.delete<{ Params: { id: string } }>('/customers/:id', async (req, reply) => {
    const sites = await db.select().from(schema.sites).where(eq(schema.sites.customerId, req.params.id));
    if (sites.length > 0) {
      return reply.code(409).send({ error: 'Kunde hat noch Standorte. Bitte zuerst die Standorte entfernen.' });
    }
    await db.delete(schema.customers).where(eq(schema.customers.id, req.params.id));
    return { ok: true };
  });

  /** Standort anlegen: erzeugt eine MeshCentral-Gerätegruppe "<Kunde> / <Standort>" (oder übernimmt eine vorhandene). */
  app.post<{ Params: { id: string } }>('/customers/:id/sites', async (req, reply) => {
    const body = siteBody.parse(req.body);
    const [customer] = await db.select().from(schema.customers).where(eq(schema.customers.id, req.params.id));
    if (!customer) return reply.code(404).send({ error: 'Kunde nicht gefunden' });

    let meshId = body.meshId;
    if (meshId) {
      if (!mesh.groups.has(meshId)) return reply.code(400).send({ error: 'Gerätegruppe existiert nicht in MeshCentral' });
    } else {
      meshId = await mesh.createGroup(`${customer.name} / ${body.name}`, `RMM-Standort von ${customer.name}`);
    }
    const [row] = await db.insert(schema.sites).values({ customerId: customer.id, name: body.name, meshId }).returning();
    return reply.code(201).send(row);
  });

  app.patch<{ Params: { id: string } }>('/sites/:id', async (req, reply) => {
    const body = siteBody.pick({ name: true }).parse(req.body);
    const [site] = await db.select().from(schema.sites).where(eq(schema.sites.id, req.params.id));
    if (!site) return reply.code(404).send({ error: 'Standort nicht gefunden' });
    const [customer] = await db.select().from(schema.customers).where(eq(schema.customers.id, site.customerId));
    await mesh.renameGroup(site.meshId, `${customer!.name} / ${body.name}`).catch(() => {});
    const [row] = await db.update(schema.sites).set({ name: body.name }).where(eq(schema.sites.id, site.id)).returning();
    return row;
  });

  /** Zuordnung lösen – die MeshCentral-Gruppe und ihre Geräte bleiben erhalten (tauchen dann unter "Nicht zugeordnet" auf). */
  app.delete<{ Params: { id: string } }>('/sites/:id', async (req) => {
    await db.delete(schema.sites).where(eq(schema.sites.id, req.params.id));
    return { ok: true };
  });

  /**
   * Standort samt gültiger MeshCentral-Gerätegruppe. Fehlt die Gruppe in MeshCentral (z. B. nach Verlust der
   * MeshCentral-Datenbank), wird sie neu angelegt und der Standort umgehängt.
   */
  async function siteWithGroup(siteId: string) {
    const [site] = await db.select().from(schema.sites).where(eq(schema.sites.id, siteId));
    if (!site) throw Object.assign(new Error('Standort nicht gefunden'), { statusCode: 404 });
    if (!mesh.groupsLoaded) throw Object.assign(new Error(NOT_CONNECTED), { statusCode: 503 });
    if (mesh.groups.has(site.meshId)) return site;
    const [customer] = await db.select().from(schema.customers).where(eq(schema.customers.id, site.customerId));
    const meshId = await mesh.createGroup(`${customer?.name ?? 'Kunde'} / ${site.name}`, `RMM-Standort von ${customer?.name ?? ''}`);
    const [updated] = await db.update(schema.sites).set({ meshId }).where(eq(schema.sites.id, site.id)).returning();
    app.log.warn({ site: site.name }, 'MeshCentral-Gruppe des Standorts fehlte und wurde neu angelegt');
    return updated!;
  }

  /** Agent-Installation für einen Standort: Einladungslink + direkte Downloads. */
  app.get<{ Params: { id: string } }>('/sites/:id/installer', async (req) => {
    const site = await siteWithGroup(req.params.id);
    // Linux-Befehl und Einladungslink werden auf dem Zielgerät bzw. vom Endkunden geöffnet: öffentliche Adresse
    const base = env.MESH_PUBLIC_URL.replace(/\/$/, '');
    const invite = new URL(await mesh.createInviteLink(site.meshId, 0));
    const inviteUrl = base + invite.pathname + invite.search;
    const mid = encodeURIComponent(shortId(site.meshId));
    return {
      inviteUrl,
      // Downloads laufen über die Konsole selbst (gleiche Adresse, kein Zertifikatsdialog, kein Sprung zu MeshCentral)
      downloads: WINDOWS_AGENTS.map(([id, os]) => ({ os, url: `/api/sites/${site.id}/agent/${id}` })),
      directBase: base,
      linuxCommand: `wget -q "${base}/meshagents?script=1" -O ./meshinstall.sh --no-check-certificate && chmod 755 ./meshinstall.sh && sudo -E ./meshinstall.sh ${base} '${shortId(site.meshId)}'`,
    };
  });

  /** Windows-Agent mit eingebetteter Standort-Konfiguration: von MeshCentral (intern) holen und durchreichen */
  app.get<{ Params: { id: string; agent: string } }>('/sites/:id/agent/:agent', async (req, reply) => {
    if (!WINDOWS_AGENTS.some(([id]) => id === req.params.agent)) return reply.code(404).send({ error: 'Unbekannter Agent-Typ' });
    const site = await siteWithGroup(req.params.id);
    const url = `${env.MESH_URL.replace(/\/$/, '')}/meshagents?id=${req.params.agent}&meshid=${encodeURIComponent(shortId(site.meshId))}&installflags=0`;

    const upstream = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      https.get(url, { rejectUnauthorized: !env.MESH_TLS_INSECURE, timeout: 60_000 }, resolve).on('error', reject).on('timeout', function (this: any) {
        this.destroy(new Error('Zeitüberschreitung beim Abruf des Agenten'));
      });
    }).catch((err: Error) => {
      throw Object.assign(new Error(`MeshCentral nicht erreichbar: ${err.message}`), { statusCode: 502 });
    });
    if (upstream.statusCode !== 200) {
      upstream.resume();
      return reply.code(502).send({ error: `MeshCentral lieferte keinen Agenten (HTTP ${upstream.statusCode})` });
    }
    reply.header('Content-Type', upstream.headers['content-type'] ?? 'application/octet-stream');
    if (upstream.headers['content-length']) reply.header('Content-Length', upstream.headers['content-length']);
    reply.header('Content-Disposition', upstream.headers['content-disposition'] ?? 'attachment; filename="meshagent.exe"');
    reply.header('Cache-Control', 'no-store');
    return reply.send(upstream);
  });
};

const WINDOWS_AGENTS: [string, string][] = [
  ['4', 'Windows (64 Bit)'],
  ['3', 'Windows (32 Bit)'],
  ['43', 'Windows ARM64'],
];
