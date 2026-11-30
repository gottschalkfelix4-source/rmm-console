import type { FastifyPluginAsync } from 'fastify';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '../db/index.js';
import { AUTH_COOKIE, type AuthUser } from '../app.js';

const loginBody = z.object({ email: z.string().email(), password: z.string().min(1) });

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post('/login', async (req, reply) => {
    const { email, password } = loginBody.parse(req.body);
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email.toLowerCase()));
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return reply.code(401).send({ error: 'E-Mail oder Passwort falsch' });
    }
    const payload: AuthUser = { sub: user.id, email: user.email, name: user.name, role: user.role };
    const token = await reply.jwtSign(payload);
    reply.setCookie(AUTH_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      // Nur über HTTPS senden, wenn die Konsole per HTTPS aufgerufen wird (auch hinter einem Proxy)
      secure: req.protocol === 'https',
      maxAge: 12 * 60 * 60,
    });
    return { user: payload };
  });

  app.post('/logout', async (_req, reply) => {
    reply.clearCookie(AUTH_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/me', { onRequest: app.requireAuth }, async (req) => ({ user: req.user }));
};
