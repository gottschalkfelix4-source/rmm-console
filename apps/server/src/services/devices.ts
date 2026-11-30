import { eq } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import { isAgentOnline, type MeshClient } from '../mesh/client.js';
import type { MeshNode } from '../mesh/types.js';

export type DeviceClass = 'workstation' | 'laptop' | 'server' | 'other';

export interface DeviceDto {
  id: string; // Kurz-ID (Teil nach "node//"), URL-tauglich nach encodeURIComponent
  name: string;
  hostname: string | null;
  os: string | null;
  ip: string | null;
  deviceClass: DeviceClass;
  online: boolean;
  lastSeen: number | null;
  agentVersion: number | null;
  groupName: string | null;
  customer: { id: string; name: string } | null;
  site: { id: string; name: string } | null;
  tags: string[];
  description: string | null;
  /** Schlechtester Zustand offener Alarme */
  health: 'ok' | 'warning' | 'failed';
  alertCount: number;
}

/** Liefert Alarmzustand je Gerät (vom Monitoring) */
export type HealthLookup = (nodeId: string) => { health: 'ok' | 'warning' | 'failed'; alerts: number };

export interface SiteRef {
  id: string;
  name: string;
  customerId: string;
  customerName: string;
}

export const shortId = (meshObjectId: string) => meshObjectId.split('/')[2] ?? meshObjectId;
export const nodeIdFromShort = (id: string) => (id.startsWith('node/') ? id : `node//${id}`);

export function classify(node: MeshNode): DeviceClass {
  const os = (node.osdesc ?? '').toLowerCase();
  if (os.includes('server')) return 'server';
  // MeshCentral-Icons: 1 Desktop, 2 Laptop, 3 Telefon, 4 Server, 5 Router …
  if (node.icon === 4) return 'server';
  if (node.icon === 2) return 'laptop';
  if (node.icon === 1 || os.includes('windows') || os.includes('mac')) return 'workstation';
  return 'other';
}

/** Zuordnung MeshCentral-Gerätegruppe → Standort/Kunde aus der DB laden. */
export async function loadSiteIndex(): Promise<Map<string, SiteRef>> {
  const rows = await db
    .select({
      id: schema.sites.id,
      name: schema.sites.name,
      meshId: schema.sites.meshId,
      customerId: schema.customers.id,
      customerName: schema.customers.name,
    })
    .from(schema.sites)
    .innerJoin(schema.customers, eq(schema.sites.customerId, schema.customers.id));
  return new Map(rows.map((r) => [r.meshId, r]));
}

export function toDto(mesh: MeshClient, node: MeshNode, sites: Map<string, SiteRef>, healthOf?: HealthLookup): DeviceDto {
  const site = sites.get(node.meshid);
  const h = healthOf?.(node._id) ?? { health: 'ok' as const, alerts: 0 };
  return {
    id: shortId(node._id),
    name: node.name,
    hostname: node.rname ?? node.host ?? null,
    os: node.osdesc ?? null,
    ip: node.ip ?? null,
    deviceClass: classify(node),
    online: isAgentOnline(node),
    lastSeen: mesh.lastSeen.get(node._id) ?? null,
    agentVersion: node.agent?.ver || null,
    groupName: mesh.groups.get(node.meshid)?.name ?? null,
    customer: site ? { id: site.customerId, name: site.customerName } : null,
    site: site ? { id: site.id, name: site.name } : null,
    tags: node.tags ?? [],
    description: node.desc ?? null,
    health: h.health,
    alertCount: h.alerts,
  };
}
