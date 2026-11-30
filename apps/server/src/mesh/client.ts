import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import type { MeshEvent, MeshGroup, MeshNode } from './types.js';

interface Pending {
  resolve: (msg: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
  /** result enthält Nutzdaten (z. B. Befehlsausgabe) statt eines Status */
  rawResult: boolean;
}

export interface MeshClientOptions {
  url: string; // https://host:port
  user: string;
  password: string;
  insecureTls?: boolean;
  log?: (level: 'info' | 'warn' | 'error', msg: string) => void;
}

/**
 * Hält eine dauerhafte Verbindung zur MeshCentral-Control-API (/control.ashx),
 * spiegelt Gerätegruppen und Geräte im Speicher und meldet Änderungen per Event:
 *   'devices' – Geräteliste hat sich geändert (payload: geänderte nodeIds)
 *   'groups'  – Gerätegruppen haben sich geändert
 *   'status'  – Verbindung zu MeshCentral auf/zu (payload: boolean)
 */
export class MeshClient extends EventEmitter {
  readonly groups = new Map<string, MeshGroup>();
  readonly nodes = new Map<string, MeshNode>();
  /** Zeitpunkt der letzten Agent-Verbindung (ms) je Gerät */
  readonly lastSeen = new Map<string, number>();

  private ws: WebSocket | null = null;
  private pending = new Map<string, Pending>();
  private seq = 0;
  private reconnectDelay = 1000;
  private pingTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private _connected = false;
  private _groupsLoaded = false;

  constructor(private readonly opts: MeshClientOptions) {
    super();
  }

  get connected() {
    return this._connected;
  }

  /** Gruppenliste seit der aktuellen Verbindung vollständig geladen */
  get groupsLoaded() {
    return this._connected && this._groupsLoaded;
  }

  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    this.ws?.close();
  }

  private log(level: 'info' | 'warn' | 'error', msg: string) {
    this.opts.log?.(level, `[mesh] ${msg}`);
  }

  private connect() {
    const wsUrl = this.opts.url.replace(/^http/, 'ws').replace(/\/$/, '') + '/control.ashx';
    const auth =
      Buffer.from(this.opts.user).toString('base64') + ',' + Buffer.from(this.opts.password).toString('base64');

    const ws = new WebSocket(wsUrl, {
      headers: { 'x-meshauth': auth },
      rejectUnauthorized: !this.opts.insecureTls,
    });
    this.ws = ws;

    ws.on('open', () => {
      this.log('info', `verbunden mit ${wsUrl}`);
      this.reconnectDelay = 1000;
      this.setConnected(true);
      this.pingTimer = setInterval(() => this.send({ action: 'ping' }), 30_000);
      this.refreshAll().catch((err) => this.log('error', `Initiales Laden fehlgeschlagen: ${err.message}`));
    });

    ws.on('message', (data) => {
      let msg: any;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      this.handleMessage(msg);
    });

    ws.on('error', (err) => this.log('warn', `WebSocket-Fehler: ${err.message}`));

    ws.on('close', () => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = null;
      this.setConnected(false);
      this._groupsLoaded = false;
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error('Verbindung zu MeshCentral getrennt'));
        this.pending.delete(id);
      }
      if (this.stopped) return;
      this.log('warn', `Verbindung getrennt, neuer Versuch in ${this.reconnectDelay / 1000}s`);
      setTimeout(() => this.connect(), this.reconnectDelay);
      // Höchstens 5 s Pause: MeshCentral im selben Container braucht beim Start mitunter Minuten
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, 5_000);
    });
  }

  private setConnected(v: boolean) {
    if (this._connected === v) return;
    this._connected = v;
    this.emit('status', v);
  }

  private send(obj: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  /**
   * Sendet einen Befehl und wartet auf die Antwort. MeshCentral spiegelt je nach Befehl
   * entweder `responseid` oder `tag` zurück – wir setzen beides auf dieselbe ID.
   */
  request<T = any>(
    command: Record<string, unknown>,
    timeoutMs = 15_000,
    rawResult = false,
    /** false: nur über `tag` zuordnen (z. B. bei Agent-Nachrichten, die MeshCentral vorab per responseid quittiert) */
    withResponseId = true,
  ): Promise<T> {
    if (!this._connected) return Promise.reject(Object.assign(new Error(NOT_CONNECTED), { statusCode: 503 }));
    const id = `rmm-${++this.seq}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Zeitüberschreitung bei MeshCentral-Befehl "${String(command.action)}"`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, rawResult });
      this.send(withResponseId ? { ...command, responseid: id, tag: id } : { ...command, tag: id });
    });
  }

  private handleMessage(msg: any) {
    const id = msg.responseid ?? msg.tag;
    if (typeof id === 'string' && this.pending.has(id)) {
      const p = this.pending.get(id)!;
      this.pending.delete(id);
      clearTimeout(p.timer);
      // Fehler meldet MeshCentral als result-String ungleich "ok"
      if (!p.rawResult && typeof msg.result === 'string' && msg.result !== 'ok' && msg.result !== 'OK') {
        p.reject(new Error(msg.result));
      } else {
        p.resolve(msg);
      }
      return;
    }

    switch (msg.action) {
      case 'event':
        if (msg.event) this.handleEvent(msg.event as MeshEvent);
        break;
      case 'close':
        this.log('error', `MeshCentral hat die Sitzung beendet: ${msg.cause ?? ''} ${msg.msg ?? ''}`);
        break;
    }
  }

  private handleEvent(ev: MeshEvent) {
    switch (ev.action) {
      case 'nodeconnect': {
        const node = ev.nodeid ? this.nodes.get(ev.nodeid) : undefined;
        if (!node) return;
        const wasOnline = isAgentOnline(node);
        node.conn = ev.conn ?? 0;
        node.pwr = ev.pwr ?? node.pwr;
        if (wasOnline !== isAgentOnline(node)) this.lastSeen.set(node._id, Date.now());
        this.emit('devices', [node._id]);
        break;
      }
      case 'addnode':
      case 'changenode': {
        if (!ev.node) return;
        const prev = this.nodes.get(ev.node._id);
        // changenode-Ereignisse enthalten conn/pwr nicht zuverlässig – vorhandenen Status behalten
        this.nodes.set(ev.node._id, { ...prev, ...ev.node, conn: ev.node.conn ?? prev?.conn, pwr: ev.node.pwr ?? prev?.pwr });
        this.emit('devices', [ev.node._id]);
        break;
      }
      case 'removenode':
        if (ev.nodeid && this.nodes.delete(ev.nodeid)) this.emit('devices', [ev.nodeid]);
        break;
      case 'createmesh':
      case 'meshchange':
      case 'deletemesh':
        this.refreshGroups().catch(() => {});
        break;
    }
  }

  async refreshAll() {
    await this.refreshGroups();
    await this.refreshNodes();
  }

  async refreshGroups() {
    const res = await this.request<{ meshes: MeshGroup[] }>({ action: 'meshes' });
    this.groups.clear();
    for (const m of res.meshes ?? []) this.groups.set(m._id, m);
    this._groupsLoaded = true;
    this.emit('groups');
  }

  async refreshNodes() {
    const res = await this.request<{ nodes: Record<string, MeshNode[]> }>({ action: 'nodes' });
    this.nodes.clear();
    for (const [meshid, list] of Object.entries(res.nodes ?? {})) {
      for (const n of list) this.nodes.set(n._id, { ...n, meshid: n.meshid ?? meshid });
    }
    try {
      const lc = await this.request<{ lastconnects: Record<string, number> }>({ action: 'lastconnects' });
      for (const [nodeid, time] of Object.entries(lc.lastconnects ?? {})) this.lastSeen.set(nodeid, time);
    } catch (err) {
      this.log('warn', `lastconnects fehlgeschlagen: ${(err as Error).message}`);
    }
    this.emit('devices', [...this.nodes.keys()]);
  }

  // ---- Befehle -------------------------------------------------------------

  async createGroup(name: string, desc = ''): Promise<string> {
    const res = await this.request<{ meshid: string }>({ action: 'createmesh', meshname: name, meshtype: 2, desc });
    await this.refreshGroups();
    return res.meshid;
  }

  async renameGroup(meshid: string, name: string) {
    await this.request({ action: 'editmesh', meshid, meshname: name });
  }

  async createInviteLink(meshid: string, expireHours = 0): Promise<string> {
    const res = await this.request<{ url: string }>({ action: 'createInviteLink', meshid, expire: expireHours, flags: 0 });
    return res.url;
  }

  async getSysInfo(nodeid: string): Promise<any> {
    return this.request({ action: 'getsysinfo', nodeid });
  }

  /**
   * CPU- und RAM-Auslastung direkt vom Agenten (über den Nachrichtenkanal, erzeugt keine
   * Einträge im MeshCentral-Ereignisprotokoll). cpu ist null, wenn der Agent keinen Wert liefert.
   */
  async cpuInfo(nodeid: string): Promise<{ cpu: number | null; memory: number | null }> {
    const res = await this.request<any>({ action: 'msg', type: 'cpuinfo', nodeid }, 10_000, false, false);
    const cpu = typeof res.cpu?.total === 'number' ? res.cpu.total : null;
    const memory = typeof res.memory?.percentConsumed === 'number' ? res.memory.percentConsumed : null;
    return { cpu, memory };
  }

  /**
   * Führt Befehle auf dem Gerät aus und liefert die Ausgabe.
   * type: 1 = cmd, 2 = PowerShell, 3 = Linux/macOS-Shell. Achtung: MeshCentral protokolliert jeden Aufruf.
   */
  async runCommands(nodeid: string, type: 1 | 2 | 3, cmds: string, timeoutMs = 60_000): Promise<string> {
    const res = await this.request<any>(
      { action: 'runcommands', nodeids: [nodeid], type, cmds, runAsUser: 0, reply: true },
      timeoutMs,
      true,
    );
    if (res.action === 'runcommands') throw new Error(String(res.result)); // Fehler von MeshCentral (z. B. Agent nicht verbunden)
    return String(res.result ?? '');
  }

  /** Befehl ohne Antwort senden (z. B. poweraction, das keine Bestätigung zurückgibt). */
  fire(command: Record<string, unknown>) {
    if (!this._connected) throw Object.assign(new Error(NOT_CONNECTED), { statusCode: 503 });
    this.send(command);
  }
}

export const NOT_CONNECTED =
  'MeshCentral ist gerade nicht erreichbar. Direkt nach dem Start des Containers kann das einige Minuten dauern – bitte gleich noch einmal versuchen.';

export function isAgentOnline(node: MeshNode) {
  return ((node.conn ?? 0) & 1) !== 0;
}
