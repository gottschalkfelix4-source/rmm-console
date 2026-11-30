import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { env } from './env.js';
import { MeshClient } from './mesh/client.js';
import { registerMeshProxy } from './mesh/proxy.js';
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

  // MeshCentral (Remote-Fenster, Installer, Agenten) unter derselben Adresse wie die Konsole
  registerMeshProxy(app);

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
