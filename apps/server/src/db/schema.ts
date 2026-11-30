import {
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** Techniker/Operatoren der RMM-Oberfläche (unabhängig von MeshCentral-Benutzern). */
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['admin', 'technician'] }).notNull().default('technician'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Kunden – oberste Ebene unterhalb der Service-Organisation (wie in N-central). */
export const customers = pgTable('customers', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Standorte eines Kunden. Jeder Standort entspricht genau einer MeshCentral-Gerätegruppe,
 * damit Agenten-Installer standortbezogen sind und Geräte automatisch zugeordnet werden.
 */
export const sites = pgTable(
  'sites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    meshId: text('mesh_id').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('sites_customer_name_idx').on(t.customerId, t.name)],
);

// ---- Monitoring & Alarme -----------------------------------------------------

export const CHECK_TYPES = ['offline', 'cpu', 'memory', 'disk'] as const;
export type CheckType = (typeof CHECK_TYPES)[number];
export type Severity = 'warning' | 'failed';

/**
 * Überwachungsregel mit Schwellwerten. Gilt für die ganze Service-Organisation
 * (beide Scope-Felder leer), einen Kunden oder einen Standort.
 * Schwellwerte: cpu/memory/disk = Auslastung in %, offline = Minuten ohne Agent-Verbindung.
 */
export const monitorRules = pgTable('monitor_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  checkType: text('check_type', { enum: CHECK_TYPES }).notNull(),
  enabled: boolean('enabled').notNull().default(true),
  customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'cascade' }),
  siteId: uuid('site_id').references(() => sites.id, { onDelete: 'cascade' }),
  warnThreshold: real('warn_threshold'),
  failThreshold: real('fail_threshold'),
  /** Wie lange der Zustand anhalten muss, bevor ein Alarm entsteht (nur cpu/memory) */
  durationMinutes: integer('duration_minutes').notNull().default(5),
  notify: boolean('notify').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Zeitreihe der Messwerte je Gerät (wird nach einigen Tagen bereinigt). */
export const deviceMetrics = pgTable(
  'device_metrics',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    nodeId: text('node_id').notNull(),
    ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
    cpu: real('cpu'),
    memory: real('memory'),
    disks: jsonb('disks').$type<DiskSample[]>(),
  },
  (t) => [index('device_metrics_node_ts_idx').on(t.nodeId, t.ts)],
);

export interface DiskSample {
  name: string;
  label?: string;
  size: number; // Bytes
  free: number; // Bytes
}

/** Aktueller Zustand jeder Prüfung je Gerät (eine Zeile je Gerät × Regel). */
export const checkStates = pgTable(
  'check_states',
  {
    nodeId: text('node_id').notNull(),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => monitorRules.id, { onDelete: 'cascade' }),
    state: text('state', { enum: ['ok', 'warning', 'failed', 'nodata'] }).notNull(),
    value: real('value'),
    detail: text('detail'),
    since: timestamp('since', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.nodeId, t.ruleId] })],
);

export const alerts = pgTable(
  'alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    nodeId: text('node_id').notNull(),
    deviceName: text('device_name').notNull(),
    ruleId: uuid('rule_id').references(() => monitorRules.id, { onDelete: 'set null' }),
    ruleName: text('rule_name').notNull(),
    checkType: text('check_type', { enum: CHECK_TYPES }).notNull(),
    severity: text('severity', { enum: ['warning', 'failed'] }).notNull(),
    status: text('status', { enum: ['active', 'acknowledged', 'resolved'] }).notNull().default('active'),
    message: text('message').notNull(),
    value: real('value'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    acknowledgedBy: text('acknowledged_by'),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  },
  (t) => [index('alerts_status_idx').on(t.status), index('alerts_node_idx').on(t.nodeId)],
);

/** Benachrichtigungskanäle: Webhook (Teams, Slack, eigene Systeme) oder E-Mail. */
export const notificationChannels = pgTable('notification_channels', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  type: text('type', { enum: ['webhook', 'email'] }).notNull(),
  /** Webhook-URL bzw. kommagetrennte E-Mail-Adressen */
  target: text('target').notNull(),
  minSeverity: text('min_severity', { enum: ['warning', 'failed'] }).notNull().default('failed'),
  notifyResolved: boolean('notify_resolved').notNull().default(true),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---- Patch-Management --------------------------------------------------------

/** Einheitliche Patch-Kategorien (Windows-Update-Klassifizierungen bzw. Linux-Paketquellen) */
export const PATCH_CATEGORIES = ['security', 'critical', 'definition', 'rollup', 'feature', 'driver', 'update', 'upgrade', 'other'] as const;
export type PatchCategory = (typeof PATCH_CATEGORIES)[number];
export const PATCH_MANAGERS = ['windows', 'apt', 'dnf', 'unsupported'] as const;
export type PatchManager = (typeof PATCH_MANAGERS)[number];

/**
 * Patch-Richtlinie für die Service-Organisation, einen Kunden oder einen Standort.
 * Für ein Gerät gilt die spezifischste aktive Richtlinie (Standort vor Kunde vor Service-Organisation).
 */
export const patchPolicies = pgTable('patch_policies', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'cascade' }),
  siteId: uuid('site_id').references(() => sites.id, { onDelete: 'cascade' }),
  /** Kategorien, die ohne manuelle Freigabe als genehmigt gelten */
  autoApprove: jsonb('auto_approve').$type<PatchCategory[]>().notNull().default([]),
  scanIntervalHours: integer('scan_interval_hours').notNull().default(12),
  /** Wochentage des Wartungsfensters (0 = Sonntag … 6 = Samstag); leer = keine automatische Installation */
  installDays: jsonb('install_days').$type<number[]>().notNull().default([]),
  /** Beginn des Wartungsfensters, "HH:MM" in Serverzeit */
  installTime: text('install_time').notNull().default('03:00'),
  windowHours: integer('window_hours').notNull().default(3),
  rebootMode: text('reboot_mode', { enum: ['never', 'if-required'] }).notNull().default('if-required'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Manuelle Freigabe oder Ablehnung eines Patches (gilt für alle Geräte). */
export const patchApprovals = pgTable('patch_approvals', {
  patchKey: text('patch_key').primaryKey(),
  state: text('state', { enum: ['approved', 'declined'] }).notNull(),
  title: text('title').notNull(),
  decidedBy: text('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Patches je Gerät: fehlend oder (seit dem letzten Scan nicht mehr fehlend) installiert. */
export const devicePatches = pgTable(
  'device_patches',
  {
    nodeId: text('node_id').notNull(),
    patchKey: text('patch_key').notNull(),
    /** ID für die Installation: UpdateID (Windows) bzw. Paketname (Linux) */
    packageId: text('package_id').notNull(),
    title: text('title').notNull(),
    kb: text('kb'),
    category: text('category', { enum: PATCH_CATEGORIES }).notNull(),
    severity: text('severity'),
    version: text('version'),
    fromVersion: text('from_version'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    status: text('status', { enum: ['missing', 'installed'] }).notNull().default('missing'),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    installedAt: timestamp('installed_at', { withTimezone: true }),
    /** Fehler beim letzten Installationsversuch */
    lastError: text('last_error'),
  },
  (t) => [primaryKey({ columns: [t.nodeId, t.patchKey] }), index('device_patches_key_idx').on(t.patchKey)],
);

/** Patch-Zustand je Gerät (Ergebnis des letzten Scans). */
export const patchDeviceState = pgTable('patch_device_state', {
  nodeId: text('node_id').primaryKey(),
  manager: text('manager', { enum: PATCH_MANAGERS }).notNull(),
  lastScanAt: timestamp('last_scan_at', { withTimezone: true }),
  lastScanError: text('last_scan_error'),
  lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
  rebootRequired: boolean('reboot_required').notNull().default(false),
  lastInstallAt: timestamp('last_install_at', { withTimezone: true }),
  /** Wartungsfenster, in dem zuletzt automatisch installiert wurde */
  lastWindowKey: text('last_window_key'),
});

export interface PatchJobItem {
  key: string;
  title: string;
  result?: 'installed' | 'failed';
  error?: string;
}

/** Patch-Aufträge (Scan oder Installation) mit Ergebnis. */
export const patchJobs = pgTable(
  'patch_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    nodeId: text('node_id').notNull(),
    deviceName: text('device_name').notNull(),
    kind: text('kind', { enum: ['scan', 'install'] }).notNull(),
    trigger: text('trigger', { enum: ['manual', 'schedule'] }).notNull(),
    status: text('status', { enum: ['queued', 'running', 'succeeded', 'partial', 'failed'] }).notNull().default('queued'),
    /** Nur Installation: ausgewählte Patches (leer = alle genehmigten) */
    items: jsonb('items').$type<PatchJobItem[]>().notNull().default([]),
    onlyKeys: jsonb('only_keys').$type<string[] | null>(),
    reboot: boolean('reboot').notNull().default(false),
    rebootRequired: boolean('reboot_required').notNull().default(false),
    rebooted: boolean('rebooted').notNull().default(false),
    message: text('message'),
    requestedBy: text('requested_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('patch_jobs_node_idx').on(t.nodeId), index('patch_jobs_created_idx').on(t.createdAt)],
);
