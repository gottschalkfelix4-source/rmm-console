/** Ausschnitt eines MeshCentral-Geräteobjekts (Feldnamen wie in MeshCentral). */
export interface MeshNode {
  _id: string; // node//<id>
  name: string;
  rname?: string; // vom Agenten gemeldeter Rechnername
  host?: string;
  meshid: string;
  osdesc?: string;
  ip?: string;
  icon?: number;
  desc?: string;
  tags?: string[];
  /** Verbindungs-Bitmaske: 1 = Agent, 2 = CIRA, 4 = AMT, 8 = Relay, 16 = MQTT */
  conn?: number;
  /** Energiezustand: 1 = an, 6 = aus, 0 = unbekannt … */
  pwr?: number;
  agent?: { id: number; ver?: number; caps?: number };
  users?: string[];
  lastbootuptime?: number;
  av?: { product: string; enabled?: boolean; updated?: boolean }[];
  wsc?: { antiVirus?: string; autoUpdate?: string; firewall?: string };
}

export interface MeshGroup {
  _id: string; // mesh//<id>
  name: string;
  desc?: string;
  mtype: number;
}

/** Ereignis, das MeshCentral an angemeldete Sitzungen sendet. */
export interface MeshEvent {
  action: string;
  etype?: string;
  nodeid?: string;
  meshid?: string;
  conn?: number;
  pwr?: number;
  node?: MeshNode;
  [key: string]: unknown;
}
