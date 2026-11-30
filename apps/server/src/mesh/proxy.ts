import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import httpProxy from 'http-proxy';
import type { FastifyInstance } from 'fastify';
import { env } from '../env.js';

/**
 * Leitet MeshCentral über die Konsole weiter (HTTP und WebSocket), damit Remote-Fenster, Installer und
 * Agenten unter derselben Adresse funktionieren wie die Konsole – im LAN und hinter einem Reverse-Proxy.
 *
 * - /mesh/…       → MeshCentral /…   (Einstieg des Remote-Fensters, relative Ressourcen)
 * - /*.ashx, /meshagents, /agentinvite … → unverändert an MeshCentral (absolute Pfade und WebSockets
 *   der MeshCentral-Oberfläche, Agent-Verbindung agent.ashx, Installer)
 */

/** Pfade, die MeshCentral an der Wurzel verwendet und die die Konsole selbst nicht belegt */
const ROOT_PATHS = new Set([
  'meshagents', 'meshsettings', 'meshosxagent', 'agentinvite', 'invite', 'logout', 'tokenlogin', 'player', 'player.htm',
  'sharing', 'messenger', 'messenger.png', 'terms', 'xterm', 'ssh.html', 'mstsc.html', 'translations', 'manifest.json',
  'MeshServerRootCert.cer', 'pluginHandler.js', 'logo.png', 'loginlogo.png', 'pwalogo.png', 'welcome.jpg', 'welcome.png',
  'checkmail', 'changepassword', 'resetaccount', 'resetpassword', 'createaccount', 'deleteaccount', 'add-duo',
  'favicon.ico', 'favicon-16x16.png', 'favicon-32x32.png', 'favicon-303x303.png', 'android-chrome-192x192.png',
  'android-chrome-512x512.png', 'robots.txt',
]);
/** Verzeichnisse von MeshCentral an der Wurzel */
const ROOT_DIRS = ['scripts', 'styles', 'images', 'sounds', 'js', 'novnc', 'mstsc', 'userfiles', 'icons', 'ipkvm.ashx'];

/** Liefert den Pfad bei MeshCentral oder null, wenn die Anfrage zur Konsole gehört */
export function meshTarget(url: string, method = 'GET'): string | null {
  const q = url.indexOf('?');
  const path = q < 0 ? url : url.slice(0, q);
  const query = q < 0 ? '' : url.slice(q);

  if (path === '/mesh' || path.startsWith('/mesh/')) return (path.slice(5) || '/') + query;
  const first = path.split('/')[1] ?? '';
  if (first.endsWith('.ashx')) return url;
  if (ROOT_PATHS.has(first) && path === `/${first}`) return url;
  if (ROOT_DIRS.includes(first) && path.length > first.length + 1) return url;
  if (first.startsWith('auth-')) return url;
  if (path === '/login' && method === 'POST') return url;
  // Frühere Remote-Links (vor /mesh/) auf der Wurzel
  if (path === '/' && /(^|[?&])(login|gotonode|node)=/.test(query)) return url;
  return null;
}

/** Wurde die Anfrage beim Browser per HTTPS gestellt (direkt oder über einen Reverse-Proxy)? */
function viaHttps(req: IncomingMessage) {
  if ((req.socket as { encrypted?: boolean }).encrypted) return true;
  const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim();
  return proto === 'https';
}

/** Kommt die Anfrage von einer Seite der Konsole selbst (oder ohne Origin, z. B. vom Agenten)? */
function sameOrigin(req: IncomingMessage) {
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return !origin;
  try {
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0]!.trim();
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function registerMeshProxy(app: FastifyInstance) {
  const proxy = httpProxy.createProxyServer({
    target: env.MESH_URL.replace(/\/$/, ''),
    secure: !env.MESH_TLS_INSECURE,
    ws: true,
    // Keine X-Forwarded-Proto-Angabe: Bei "http" leitet MeshCentral sonst auf seine eigene HTTPS-Adresse um
    xfwd: false,
    // Host des Browsers beibehalten: MeshCentral baut Links und WebSocket-Adressen aus window.location
    changeOrigin: false,
  });

  // MeshCentral prüft, ob die Herkunft (Origin) seinem eigenen Servernamen entspricht – hinter der Konsole nie der
  // Fall. Die Konsole prüft die Herkunft deshalb selbst (sameOrigin) und reicht die Anfrage ohne Origin weiter.
  // Die echte Adresse des Browsers bzw. Agenten weitergeben; MeshCentral nutzt sie, wenn es der Konsole vertraut
  // (trustedProxy), sonst sähe es alle Geräte unter der Adresse der Konsole.
  const cleanHeaders = (proxyReq: import('node:http').ClientRequest, req: IncomingMessage) => {
    proxyReq.removeHeader('x-forwarded-proto');
    proxyReq.removeHeader('origin');
    const peer = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    const prior = req.headers['x-forwarded-for'];
    proxyReq.setHeader('x-forwarded-for', prior ? `${prior}, ${peer}` : peer);
  };
  proxy.on('proxyReq', cleanHeaders);
  proxy.on('proxyReqWs', cleanHeaders);

  // MeshCentral markiert sein Sitzungs-Cookie als Secure, weil es intern TLS spricht. Ruft der Browser die
  // Konsole per HTTP auf (z. B. http://<IP>:4100 im LAN), würde er das Cookie verwerfen.
  proxy.on('proxyRes', (proxyRes, req) => {
    const cookies = proxyRes.headers['set-cookie'];
    if (cookies && !viaHttps(req)) proxyRes.headers['set-cookie'] = cookies.map((c) => c.replace(/;\s*secure/gi, ''));
  });

  proxy.on('error', (err, _req, res) => {
    app.log.warn(`MeshCentral-Weiterleitung fehlgeschlagen: ${err.message}`);
    if (res && 'writeHead' in res && !(res as ServerResponse).headersSent) {
      (res as ServerResponse).writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      (res as ServerResponse).end('MeshCentral ist gerade nicht erreichbar. Direkt nach dem Start kann das einige Minuten dauern.');
    } else if (res && 'destroy' in res) {
      (res as Duplex).destroy();
    }
  });

  app.addHook('onRequest', async (req, reply) => {
    const target = meshTarget(req.url, req.method);
    if (target === null) return;
    if (!sameOrigin(req.raw)) return reply.code(403).send({ error: 'Fremde Herkunft' });
    reply.hijack();
    req.raw.url = target;
    proxy.web(req.raw, reply.raw);
  });

  app.server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const target = meshTarget(req.url ?? '/', 'GET');
    if (target === null) return socket.destroy();
    if (!sameOrigin(req)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    req.url = target;
    proxy.ws(req, socket, head);
  });
}
