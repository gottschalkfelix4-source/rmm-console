import { z } from 'zod';

const schema = z.object({
  API_PORT: z.coerce.number().default(4100),
  WEB_ORIGIN: z.string().default('http://localhost:5180'),
  DATABASE_URL: z.string(),
  JWT_SECRET: z.string().min(32),
  ADMIN_EMAIL: z.string().email(),
  ADMIN_PASSWORD: z.string().min(8),

  /** URL, unter der das Backend MeshCentral erreicht */
  MESH_URL: z.string().url(),
  /** URL, unter der der Browser des Technikers MeshCentral erreicht (für eingebettete Remote-Sitzungen) */
  MESH_PUBLIC_URL: z.string().url(),
  MESH_USER: z.string(),
  MESH_PASSWORD: z.string(),
  /** LoginCookieEncryptionKey aus der MeshCentral-config.json (160 Hex-Zeichen) */
  MESH_LOGIN_KEY: z.string().regex(/^[0-9a-f]{160}$/i, 'muss 80 Byte als Hex sein'),
  /** Selbstsigniertes Zertifikat von MeshCentral akzeptieren (nur Entwicklung) */
  MESH_TLS_INSECURE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),

  // ---- Monitoring ----
  /** Abstand der CPU-/RAM-Messung in Sekunden */
  MONITOR_INTERVAL_SEC: z.coerce.number().min(15).default(60),
  /** Abstand der Laufwerksprüfung in Minuten (jede Prüfung erzeugt ein Ereignis in MeshCentral) */
  MONITOR_DISK_INTERVAL_MIN: z.coerce.number().min(1).default(15),
  /** Aufbewahrung der Messwerte in Tagen */
  MONITOR_RETENTION_DAYS: z.coerce.number().min(1).default(7),

  // ---- E-Mail-Versand (optional) ----
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_SECURE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().default('RMM Console <rmm@localhost>'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Ungültige Umgebungsvariablen:', z.prettifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;
