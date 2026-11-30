#!/usr/bin/env node
// Einmaliges Setup für die lokale Entwicklungsumgebung:
//  1. erzeugt .env mit zufälligen Secrets (falls noch nicht vorhanden)
//  2. erzeugt docker/meshcentral/config.json aus den Werten in .env
//  3. legt den Service-Account in MeshCentral an und macht ihn zum Admin
//  4. startet MeshCentral und Postgres
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = join(root, '.env');
const meshConfigPath = join(root, 'docker', 'meshcentral', 'config.json');

/**
 * MeshCentral braucht einen Servernamen mit Punkt (Domain oder IP), sonst schaltet es in den
 * LAN-Modus und Agenten suchen den Server nur per Multicast. Standard: erste private IPv4-Adresse.
 */
function detectLanIp() {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) return a.address;
    }
  }
  return 'localhost';
}

const rand = (n) => randomBytes(n).toString('base64url').slice(0, n);

function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

let env;
if (existsSync(envPath)) {
  env = parseEnv(readFileSync(envPath, 'utf8'));
  console.log('• .env existiert bereits, wird verwendet');
} else {
  const hostname = process.argv[2] || detectLanIp();
  const meshPort = process.argv[3] || '9443';
  env = {
    MESH_HOSTNAME: hostname,
    MESH_PORT: meshPort,
    MESH_URL: `https://localhost:${meshPort}`,
    MESH_PUBLIC_URL: `https://${hostname}:${meshPort}`,
    MESH_USER: 'rmm-service',
    MESH_PASSWORD: rand(24),
    MESH_LOGIN_KEY: randomBytes(80).toString('hex'),
    MESH_TLS_INSECURE: 'true',
    DATABASE_URL: 'postgres://rmm:rmm@localhost:5433/rmm',
    API_PORT: '4100',
    WEB_ORIGIN: 'http://localhost:5180',
    JWT_SECRET: rand(48),
    ADMIN_EMAIL: 'admin@rmm.local',
    ADMIN_PASSWORD: rand(16),
  };
  const lines = [
    '# Lokale Entwicklungsumgebung – von scripts/setup.mjs erzeugt. Nicht committen.',
    ...Object.entries(env).map(([k, v]) => `${k}=${v}`),
    '',
  ];
  writeFileSync(envPath, lines.join('\n'));
  console.log('• .env erzeugt');
}

const meshConfig = {
  $schema: 'https://raw.githubusercontent.com/Ylianst/MeshCentral/master/meshcentral-config-schema.json',
  settings: {
    cert: env.MESH_HOSTNAME,
    port: Number(env.MESH_PORT || 9443),
    aliasPort: Number(env.MESH_PORT || 9443),
    redirPort: 8081,
    WANonly: true,
    SelfUpdate: false,
    AllowFraming: true,
    WebRTC: true,
    AgentPong: 300,
    plugins: { enabled: false },
    // Gemeinsamer Schlüssel: das RMM-Backend erzeugt damit Login-Tokens für eingebettete Remote-Sitzungen.
    LoginCookieEncryptionKey: env.MESH_LOGIN_KEY,
  },
  domains: {
    '': {
      title: 'RMM Engine',
      NewAccounts: false,
      minify: true,
      localSessionRecording: false,
    },
  },
};
writeFileSync(meshConfigPath, JSON.stringify(meshConfig, null, 2) + '\n');
console.log('• docker/meshcentral/config.json erzeugt');

const run = (args, opts = {}) => execFileSync('docker', args, { cwd: root, stdio: 'inherit', ...opts });
const meshCli = (...args) =>
  run([
    'compose', 'run', '--rm', '--no-deps', '--entrypoint', 'node', 'meshcentral',
    '/opt/meshcentral/meshcentral/meshcentral',
    '--configfile', '/opt/meshcentral/meshcentral-data/config.json',
    ...args,
  ]);

console.log('• Stoppe MeshCentral (falls aktiv), um den Service-Account anzulegen …');
run(['compose', 'stop', 'meshcentral']);

// --createaccount meldet nur "User already exists", wenn es den Account schon gibt;
// --resetaccount setzt danach in jedem Fall das Passwort aus .env.
meshCli('--createaccount', env.MESH_USER, '--pass', env.MESH_PASSWORD, '--email', `${env.MESH_USER}@rmm.local`);
meshCli('--resetaccount', env.MESH_USER, '--pass', env.MESH_PASSWORD);
meshCli('--adminaccount', env.MESH_USER);

console.log('• Starte Container …');
run(['compose', 'up', '-d']);

console.log(`
Fertig.
  MeshCentral:  ${env.MESH_PUBLIC_URL}  (selbstsigniertes Zertifikat einmal im Browser akzeptieren)
  RMM-Login:    ${env.ADMIN_EMAIL}  /  Passwort steht in .env (ADMIN_PASSWORD)

Weiter mit:  npm install  &&  npm run dev
`);
