#!/usr/bin/env node
// Startet einen Linux-MeshAgent im Docker-Container als Test-Gerät.
// Aufruf:  npm run demo-agent [-- "<Standortname>"]
// Das Backend muss laufen (npm run dev). Ohne Namen wird der erste Standort genommen.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import https from 'node:https';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = Object.fromEntries(
  readFileSync(join(root, '.env'), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const apiBase = `http://127.0.0.1:${env.API_PORT || 4100}/api`;
const wantedSite = process.argv[2];

// Login am RMM-Backend
const login = await fetch(`${apiBase}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD }),
});
if (!login.ok) throw new Error(`Login am Backend fehlgeschlagen (${login.status}) – läuft "npm run dev"?`);
const cookie = login.headers.get('set-cookie').split(';')[0];
const get = async (path) => (await fetch(`${apiBase}${path}`, { headers: { cookie } })).json();

const tree = await get('/tree');
const sites = tree.customers.flatMap((c) => c.sites.map((s) => ({ ...s, label: `${c.name} / ${s.name}` })));
const site = wantedSite ? sites.find((s) => s.name === wantedSite || s.label === wantedSite) : sites[0];
if (!site) throw new Error(wantedSite ? `Standort "${wantedSite}" nicht gefunden` : 'Es gibt noch keinen Standort');

const installer = await get(`/sites/${site.id}/installer`);
const meshId = new URL(installer.downloads[0].url).searchParams.get('meshid');

// Downloads direkt von MeshCentral (selbstsigniertes Zertifikat in der Entwicklung)
const download = (url) =>
  new Promise((resolve, reject) => {
    https
      .get(url, { rejectUnauthorized: false }, (res) => {
        if (res.statusCode !== 200) return reject(new Error(`${url} → HTTP ${res.statusCode}`));
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      })
      .on('error', reject);
  });

const dir = join(root, 'docker', 'demo-agent');
mkdirSync(dir, { recursive: true });
const mesh = env.MESH_URL.replace(/\/$/, '');
writeFileSync(join(dir, 'meshagent'), await download(`${mesh}/meshagents?id=6`));
chmodSync(join(dir, 'meshagent'), 0o755);
writeFileSync(join(dir, 'meshagent.msh'), await download(`${mesh}/meshsettings?id=${encodeURIComponent(meshId)}`));
console.log(`• Agent für "${site.label}" vorbereitet`);

execFileSync('docker', ['compose', '--profile', 'demo', 'up', '-d', '--force-recreate', 'demo-agent'], { cwd: root, stdio: 'inherit' });
console.log('• Demo-Agent läuft. Er erscheint in wenigen Sekunden als "demo-linux-01" in der Geräteliste.');
