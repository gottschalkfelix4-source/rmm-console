import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { env } from '../env.js';
import { createMeshLoginToken } from '../mesh/loginToken.js';
import { loadSiteIndex, nodeIdFromShort, shortId, toDto } from '../services/devices.js';

const listQuery = z.object({
  customerId: z.string().uuid().optional(),
  siteId: z.string().uuid().optional(),
  /** "unassigned" = nur Geräte ohne Standortzuordnung */
  scope: z.enum(['unassigned']).optional(),
});

/** MeshCentral-Ansichten: 10 Allgemein, 11 Desktop, 12 Terminal, 13 Dateien, 14 Ereignisse, 15 Details */
const REMOTE_VIEWS = { desktop: 11, terminal: 12, files: 13, events: 14, details: 15 } as const;
const remoteBody = z.object({ mode: z.enum(Object.keys(REMOTE_VIEWS) as [keyof typeof REMOTE_VIEWS]) });

/** Energieaktionen über den Agenten (actiontype in MeshCentral) */
const POWER_ACTIONS = { shutdown: 2, restart: 3, sleep: 4 } as const;
const powerBody = z.object({ action: z.enum(['shutdown', 'restart', 'sleep']) });

export const deviceRoutes: FastifyPluginAsync = async (app) => {
  const mesh = app.mesh;
  const health = (id: string) => app.monitoring.healthOf(id);

  function getNodeOr404(id: string) {
    const node = mesh.nodes.get(nodeIdFromShort(id));
    if (!node) throw Object.assign(new Error('Gerät nicht gefunden'), { statusCode: 404 });
    return node;
  }

  app.get('/devices', async (req) => {
    const q = listQuery.parse(req.query);
    const sites = await loadSiteIndex();
    let list = [...mesh.nodes.values()].map((n) => toDto(mesh, n, sites, health));
    if (q.scope === 'unassigned') list = list.filter((d) => !d.site);
    if (q.customerId) list = list.filter((d) => d.customer?.id === q.customerId);
    if (q.siteId) list = list.filter((d) => d.site?.id === q.siteId);
    list.sort((a, b) => a.name.localeCompare(b.name, 'de'));
    return { devices: list, meshConnected: mesh.connected };
  });

  app.get<{ Params: { id: string } }>('/devices/:id', async (req) => {
    const node = getNodeOr404(req.params.id);
    const sites = await loadSiteIndex();
    const device = toDto(mesh, node, sites, health);

    // Hardware-/Systeminformationen, die der Agent gemeldet hat (falls vorhanden)
    let sysinfo: any = null;
    try {
      const res = await mesh.getSysInfo(node._id);
      if (!res.noinfo) sysinfo = res.hardware ?? null;
    } catch {
      /* noch keine Daten */
    }

    return {
      device,
      details: {
        users: node.users ?? [],
        lastBootTime: node.lastbootuptime ?? null,
        antivirus: node.av ?? [],
        securityCenter: node.wsc ?? null,
      },
      sysinfo,
    };
  });

  /**
   * Liefert eine URL, die die passende MeshCentral-Ansicht für das Gerät ohne eigene
   * Navigation öffnet (zum Einbetten per iframe). Das Login-Token gilt 60 Minuten.
   */
  app.post<{ Params: { id: string } }>('/devices/:id/remote', async (req) => {
    const node = getNodeOr404(req.params.id);
    const { mode } = remoteBody.parse(req.body);
    const token = createMeshLoginToken(`user//${env.MESH_USER.toLowerCase()}`, env.MESH_LOGIN_KEY);
    const params = new URLSearchParams({
      login: token,
      // "node" wertet MeshCentral serverseitig aus; "gotonode" geht verloren, weil die Seite die URL vorher bereinigt
      node: shortId(node._id),
      viewmode: String(REMOTE_VIEWS[mode]),
      hide: '31', // Kopfzeile, Tabs, Fußzeile, Titel und Gerätename ausblenden
    });
    req.log.info({ device: node.name, mode, user: req.user.email }, 'Remote-Sitzung angefordert');
    // Relativ: läuft über die MeshCentral-Weiterleitung der Konsole, egal unter welcher Adresse sie erreichbar ist
    return { url: `/mesh/?${params}` };
  });

  app.post<{ Params: { id: string } }>('/devices/:id/power', async (req) => {
    const node = getNodeOr404(req.params.id);
    const { action } = powerBody.parse(req.body);
    mesh.fire({ action: 'poweraction', nodeids: [node._id], actiontype: POWER_ACTIONS[action] });
    req.log.info({ device: node.name, action, user: req.user.email }, 'Energieaktion ausgelöst');
    return { ok: true };
  });
};
