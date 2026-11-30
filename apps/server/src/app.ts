import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { env } from './env.js';
import { MeshClient } from './mesh/client.js';
import type { MonitoringEngine } from './monitoring/engine.js';
import type { PatchEngine } from './patches/engine.js';
import { patchRoutes } from './routes/patches.js';
import { monitoringRoutes } from './routes/monitoring.js';
import { authRoutes } from './routes/auth.js';
import { customerRoutes } from './routes/customers.js';
import { deviceRoutes } from './routes/devices.js';
import { eventRoutes } from './routes/events.js';

export interface AuthUser {
  sub: string;
  email: string;
  name: string;
  role: 'admin' | 'technician';
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AuthUser;
    user: AuthUser;
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    mesh: MeshClient;
    monitoring: MonitoringEngine;
    patches: PatchEngine;
    requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export const AUTH_COOKIE = 'rmm_token';

export async function buildApp(mesh: MeshClient, monitoring: MonitoringEngine, patches: PatchEngine) {
  const app = Fastify({
    logger: { level: 'info', transport: undefined },
    // Hinter einem Reverse-Proxy (z. B. Nginx Proxy Manager) X-Forwarded-Proto auswerten
    trustProxy: true,
  });

  app.decorate('mesh', mesh);
  app.decorate('monitoring', monitoring);
  app.decorate('patches', patches);
  await app.register(cookie);
  await app.register(jwt, {
    secret: env.JWT_SECRET,
    cookie: { cookieName: AUTH_COOKIE, signed: false },
    sign: { expiresIn: '12h' },
  });

  app.decorate('requireAuth', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'Nicht angemeldet' });
    }
  });

  // Einheitliche Fehlerausgabe, u. a. für Zod-Validierungsfehler
  app.setErrorHandler((err: any, _req, reply) => {
    if (err?.name === 'ZodError') {
      return reply.code(400).send({ error: 'Ungültige Eingabe', details: err.issues });
    }
    const status = err.statusCode ?? 500;
    if (status === 503) app.log.warn(err.message); // MeshCentral (noch) nicht erreichbar – kein Programmfehler
    else if (status >= 500) app.log.error(err);
    return reply.code(status).send({ error: err.message ?? 'Interner Fehler' });
  });

  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(async (api) => {
    api.addHook('onRequest', api.requireAuth);
    api.get('/status', async () => ({ mesh: { connected: mesh.connected, url: env.MESH_PUBLIC_URL } }));
    await api.register(customerRoutes);
    await api.register(deviceRoutes);
    await api.register(eventRoutes);
    await api.register(monitoringRoutes);
    await api.register(patchRoutes);
  }, { prefix: '/api' });

  // Anfragen, die eigentlich an MeshCentral gerichtet sind, landen hier, wenn MESH_PUBLIC_URL auf die Konsole
  // zeigt. Statt der Konsole (z. B. im Remote-Fenster) eine verständliche Erklärung liefern.
  app.addHook('onRequest', async (req, reply) => {
    const [path, query = ''] = req.url.split('?');
    const meshPath = /^\/(control|meshrelay|agent|devicefile|commander)\.ashx$|^\/(meshagents|meshsettings|agentinvite)$/.test(path!);
    const meshLogin = path === '/' && /(^|&)(login|gotonode)=/.test(query);
    if (!meshPath && !meshLogin) return;
    req.log.warn({ url: path }, 'MeshCentral-Anfrage an der Konsole – MESH_PUBLIC_URL zeigt vermutlich auf die Konsole');
    return reply.code(421).type('text/html; charset=utf-8').send(wrongTargetPage(env.MESH_PUBLIC_URL));
  });

  // Gebaute Web-UI ausliefern (Container-Betrieb); in der Entwicklung übernimmt das Vite
  const webDist = env.WEB_DIST ?? fileURLToPath(new URL('../../web/dist', import.meta.url));
  if (existsSync(`${webDist}/index.html`)) {
    await app.register(fastifyStatic, { root: webDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.method !== 'GET' || req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Nicht gefunden' });
      return reply.sendFile('index.html'); // Client-seitiges Routing
    });
    app.log.info(`Web-UI wird aus ${webDist} ausgeliefert`);
  }

  return app;
}

function wrongTargetPage(meshPublicUrl: string) {
  const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Falsche MeshCentral-Adresse</title>
<style>body{font:14px system-ui,sans-serif;color:#1e293b;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.5}
code{background:#f1f5f9;padding:.1rem .3rem;border-radius:3px}h1{font-size:1.1rem}</style></head><body>
<h1>Diese Anfrage ist bei der RMM-Konsole angekommen, nicht bei MeshCentral</h1>
<p>Remote-Fenster, Agent-Installer und Einladungslinks verwenden die MeshCentral-Adresse
<code>${esc(meshPublicUrl)}</code> (Einstellung <code>MESH_PUBLIC_URL</code>, im Unraid-Template „MeshCentral-URL (Browser)“).
Diese Adresse führt zur Konsole statt zu MeshCentral.</p>
<p>Trage dort eine Adresse ein, unter der der Browser MeshCentral direkt erreicht, zum Beispiel
<code>https://192.168.1.10:4430</code> im LAN oder eine eigene Subdomain wie <code>https://mesh.example.com</code>,
die dein Reverse-Proxy (mit WebSocket-Unterstützung) an MeshCentral weiterleitet. Die Domain der Konsole selbst funktioniert dafür nicht.</p>
</body></html>`;
}
