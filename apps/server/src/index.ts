import bcrypt from 'bcryptjs';
import { env } from './env.js';
import { db, pool, runMigrations, schema } from './db/index.js';
import { MeshClient } from './mesh/client.js';
import { buildApp } from './app.js';
import { MonitoringEngine } from './monitoring/engine.js';
import { Notifier } from './monitoring/notifier.js';
import { PatchEngine } from './patches/engine.js';

async function seedAdmin() {
  const existing = await db.select({ id: schema.users.id }).from(schema.users).limit(1);
  if (existing.length > 0) return;
  await db.insert(schema.users).values({
    email: env.ADMIN_EMAIL.toLowerCase(),
    name: 'Administrator',
    passwordHash: await bcrypt.hash(env.ADMIN_PASSWORD, 12),
    role: 'admin',
  });
  console.log(`Admin-Benutzer ${env.ADMIN_EMAIL} angelegt`);
}

async function main() {
  await runMigrations();
  await seedAdmin();

  // Log-Ausgaben des Clients laufen über den Fastify-Logger, sobald die App steht
  let log: (level: 'info' | 'warn' | 'error', msg: string) => void = (level, msg) => console[level](msg);
  const mesh = new MeshClient({
    url: env.MESH_URL,
    user: env.MESH_USER,
    password: env.MESH_PASSWORD,
    insecureTls: env.MESH_TLS_INSECURE,
    log: (level, msg) => log(level, msg),
  });
  const monitoring = new MonitoringEngine(mesh, new Notifier((l, m) => log(l, m)), {
    intervalSec: env.MONITOR_INTERVAL_SEC,
    diskIntervalMin: env.MONITOR_DISK_INTERVAL_MIN,
    retentionDays: env.MONITOR_RETENTION_DAYS,
    log: (l, m) => log(l, m),
  });
  const patches = new PatchEngine(mesh, { log: (l, m) => log(l, m) });
  const app = await buildApp(mesh, monitoring, patches);
  log = (level, msg) => app.log[level](msg);
  if (new URL(env.MESH_PUBLIC_URL).origin === new URL(env.WEB_ORIGIN).origin) {
    log('warn', `MESH_PUBLIC_URL (${env.MESH_PUBLIC_URL}) ist die Adresse der Konsole. Remote-Fenster und Installer brauchen eine Adresse, die direkt zu MeshCentral führt.`);
  }
  mesh.start();
  await monitoring.start();
  await patches.start();

  await app.listen({ port: env.API_PORT, host: env.API_HOST });

  const shutdown = async () => {
    monitoring.stop();
    patches.stop();
    mesh.stop();
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
