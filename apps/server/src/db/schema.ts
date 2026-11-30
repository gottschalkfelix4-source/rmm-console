import {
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
