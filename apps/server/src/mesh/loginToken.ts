import { createCipheriv, randomBytes } from 'node:crypto';

/**
 * Erzeugt ein MeshCentral-Login-Token für `?login=…` – im selben Format wie
 * encodeCookie() in meshcentral.js (AES-256-GCM, Base64 mit @ und $ statt + und /).
 * MeshCentral akzeptiert es 60 Minuten lang und baut damit eine Web-Sitzung für `userId` auf.
 *
 * @param userId MeshCentral-Benutzer-ID, z. B. "user//rmm-service"
 * @param keyHex LoginCookieEncryptionKey (80 Byte als Hex)
 */
export function createMeshLoginToken(userId: string, keyHex: string): string {
  const key = Buffer.from(keyHex, 'hex').subarray(0, 32);
  const payload = { u: userId, a: 3, time: Math.floor(Date.now() / 1000) };
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
    .toString('base64')
    .replace(/\+/g, '@')
    .replace(/\//g, '$');
}
