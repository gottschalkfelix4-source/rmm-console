// Typen und Aufrufe der RMM-Backend-API

export type DeviceClass = 'workstation' | 'laptop' | 'server' | 'other';

export interface Device {
  id: string;
  name: string;
  hostname: string | null;
  os: string | null;
  ip: string | null;
  deviceClass: DeviceClass;
  online: boolean;
  lastSeen: number | null;
  agentVersion: number | null;
  groupName: string | null;
  customer: { id: string; name: string } | null;
  site: { id: string; name: string } | null;
  tags: string[];
  description: string | null;
  health: Health;
  alertCount: number;
}

export type Health = 'ok' | 'warning' | 'failed';
export type CheckType = 'offline' | 'cpu' | 'memory' | 'disk';
export type Severity = 'warning' | 'failed';
export type CheckState = 'ok' | 'warning' | 'failed' | 'nodata';

export interface MonitorRule {
  id: string;
  name: string;
  checkType: CheckType;
  enabled: boolean;
  customerId: string | null;
  siteId: string | null;
  warnThreshold: number | null;
  failThreshold: number | null;
  durationMinutes: number;
  notify: boolean;
}
export type MonitorRuleInput = Omit<MonitorRule, 'id'>;

export interface NotificationChannel {
  id: string;
  name: string;
  type: 'webhook' | 'email';
  target: string;
  minSeverity: Severity;
  notifyResolved: boolean;
  enabled: boolean;
}
export type NotificationChannelInput = Omit<NotificationChannel, 'id'>;

export interface Alert {
  id: string;
  deviceId: string;
  deviceName: string;
  deviceExists: boolean;
  ruleName: string;
  checkType: CheckType;
  severity: Severity;
  status: 'active' | 'acknowledged' | 'resolved';
  message: string;
  startedAt: string;
  resolvedAt: string | null;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  customer: { id: string; name: string } | null;
  site: { id: string; name: string } | null;
}

export interface DeviceCheck {
  ruleId: string;
  name: string;
  checkType: CheckType;
  warnThreshold: number | null;
  failThreshold: number | null;
  durationMinutes: number;
  state: CheckState;
  value: number | null;
  detail: string | null;
  since: number | null;
  updatedAt: number | null;
}

export interface DeviceMonitoring {
  checks: DeviceCheck[];
  disks: { ts: number; list: { name: string; label?: string; size: number; free: number }[] } | null;
  health: Health;
  alerts: number;
}

export interface MetricPoint {
  ts: number;
  cpu: number | null;
  memory: number | null;
}

export interface DeviceDetail {
  device: Device;
  details: {
    users: string[];
    lastBootTime: number | null;
    antivirus: { product: string; enabled?: boolean; updated?: boolean }[];
    securityCenter: { antiVirus?: string; autoUpdate?: string; firewall?: string } | null;
  };
  sysinfo: any;
}

export interface TreeSite {
  id: string;
  name: string;
  total: number;
  online: number;
}
export interface TreeCustomer {
  id: string;
  name: string;
  notes: string | null;
  total: number;
  online: number;
  sites: TreeSite[];
}
export interface Tree {
  customers: TreeCustomer[];
  unassigned: { meshId: string; name: string; total: number; online: number }[];
}

export interface User {
  sub: string;
  email: string;
  name: string;
  role: 'admin' | 'technician';
}

export interface Installer {
  inviteUrl: string;
  downloads: { os: string; url: string }[];
  linuxCommand: string;
  /** Adresse, unter der der Browser MeshCentral erreicht (MESH_PUBLIC_URL) */
  directBase: string;
}

export type RemoteMode = 'desktop' | 'terminal' | 'files' | 'events';

// ---- Patch-Management ---------------------------------------------------------

export type PatchCategory = 'security' | 'critical' | 'definition' | 'rollup' | 'feature' | 'driver' | 'update' | 'upgrade' | 'other';
export type PatchManager = 'windows' | 'apt' | 'dnf' | 'unsupported';
export type DevicePatchStatus = 'error' | 'install-pending' | 'reboot' | 'approval-pending' | 'not-scanned' | 'ok' | 'unsupported';
export type ApprovalState = 'approved' | 'declined' | 'pending';
export interface Approval {
  state: ApprovalState;
  source: 'manual' | 'policy' | null;
}

export interface PatchPolicy {
  id: string;
  name: string;
  enabled: boolean;
  customerId: string | null;
  siteId: string | null;
  autoApprove: PatchCategory[];
  scanIntervalHours: number;
  installDays: number[];
  installTime: string;
  windowHours: number;
  rebootMode: 'never' | 'if-required';
  nextWindow?: string | null;
}
export type PatchPolicyInput = Omit<PatchPolicy, 'id' | 'nextWindow'>;

export interface PatchDeviceSummary {
  id: string;
  name: string;
  os: string | null;
  online: boolean;
  customer: { id: string; name: string } | null;
  site: { id: string; name: string } | null;
  manager: PatchManager | null;
  status: DevicePatchStatus;
  missing: number;
  approved: number;
  pending: number;
  declined: number;
  security: number;
  failed: number;
  rebootRequired: boolean;
  lastScanAt: string | null;
  lastScanError: string | null;
  lastInstallAt: string | null;
  policy: { id: string; name: string } | null;
  nextWindow: string | null;
  activeJob: { id: string; kind: 'scan' | 'install'; status: PatchJobStatus } | null;
}

export interface CatalogPatch {
  key: string;
  title: string;
  kb: string | null;
  category: PatchCategory;
  severity: string | null;
  version: string | null;
  manager: string;
  releasedAt: string | null;
  sizeBytes: number | null;
  devices: number;
  approvedDevices: number;
  failedDevices: number;
  lastInstalledAt: string | null;
  manual: { state: 'approved' | 'declined'; by: string | null; at: string } | null;
}

export interface CatalogPatchDevice {
  id: string;
  name: string;
  online: boolean;
  customer: string | null;
  site: string | null;
  status: 'missing' | 'installed';
  installedAt: string | null;
  lastError: string | null;
  approval: Approval;
}

export type PatchJobStatus = 'queued' | 'running' | 'succeeded' | 'partial' | 'failed';
export interface PatchJob {
  id: string;
  deviceId: string;
  deviceName: string;
  kind: 'scan' | 'install';
  trigger: 'manual' | 'schedule';
  status: PatchJobStatus;
  items: { key: string; title: string; result?: 'installed' | 'failed'; error?: string }[];
  onlyKeys: string[] | null;
  reboot: boolean;
  rebootRequired: boolean;
  rebooted: boolean;
  message: string | null;
  requestedBy: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface DevicePatch {
  key: string;
  title: string;
  kb: string | null;
  category: PatchCategory;
  severity: string | null;
  version: string | null;
  fromVersion: string | null;
  sizeBytes: number | null;
  releasedAt: string | null;
  status: 'missing' | 'installed';
  firstSeenAt: string;
  installedAt: string | null;
  lastError: string | null;
  approval: Approval;
}

export interface DevicePatches {
  summary: PatchDeviceSummary;
  policy: PatchPolicy | null;
  patches: DevicePatch[];
  jobs: PatchJob[];
}

export type ScopeParams = { customerId?: string; siteId?: string; scope?: 'unassigned' };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Fehler ${res.status}`);
  return data as T;
}

export const api = {
  me: () => request<{ user: User }>('GET', '/auth/me'),
  login: (email: string, password: string) => request<{ user: User }>('POST', '/auth/login', { email, password }),
  logout: () => request('POST', '/auth/logout'),

  status: () => request<{ mesh: { connected: boolean; url: string } }>('GET', '/status'),
  tree: () => request<Tree>('GET', '/tree'),

  createCustomer: (name: string, notes?: string) => request('POST', '/customers', { name, notes }),
  updateCustomer: (id: string, data: { name?: string; notes?: string }) => request('PATCH', `/customers/${id}`, data),
  deleteCustomer: (id: string) => request('DELETE', `/customers/${id}`),

  createSite: (customerId: string, name: string, meshId?: string) =>
    request('POST', `/customers/${customerId}/sites`, { name, meshId }),
  renameSite: (id: string, name: string) => request('PATCH', `/sites/${id}`, { name }),
  deleteSite: (id: string) => request('DELETE', `/sites/${id}`),
  installer: (siteId: string) => request<Installer>('GET', `/sites/${siteId}/installer`),

  devices: (q: { customerId?: string; siteId?: string; scope?: 'unassigned' } = {}) => {
    const params = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]);
    return request<{ devices: Device[]; meshConnected: boolean }>('GET', `/devices?${params}`);
  },
  device: (id: string) => request<DeviceDetail>('GET', `/devices/${encodeURIComponent(id)}`),
  remoteUrl: (id: string, mode: RemoteMode) =>
    request<{ url: string }>('POST', `/devices/${encodeURIComponent(id)}/remote`, { mode }),
  power: (id: string, action: 'shutdown' | 'restart' | 'sleep') =>
    request('POST', `/devices/${encodeURIComponent(id)}/power`, { action }),

  // Monitoring
  deviceMonitoring: (id: string) => request<DeviceMonitoring>('GET', `/devices/${encodeURIComponent(id)}/monitoring`),
  deviceMetrics: (id: string, hours: number) =>
    request<{ hours: number; points: MetricPoint[] }>('GET', `/devices/${encodeURIComponent(id)}/metrics?hours=${hours}`),
  checkNow: (id: string) => request('POST', `/devices/${encodeURIComponent(id)}/check-now`),

  alerts: (q: { status?: 'open' | 'resolved' | 'all'; customerId?: string; siteId?: string; scope?: 'unassigned'; device?: string; days?: number } = {}) => {
    const params = new URLSearchParams(Object.entries(q).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)]));
    return request<{ alerts: Alert[] }>('GET', `/alerts?${params}`);
  },
  acknowledge: (ids: string[]) => request<{ acknowledged: number }>('POST', '/alerts/acknowledge', { ids }),

  rules: () => request<{ rules: MonitorRule[] }>('GET', '/monitoring/rules'),
  createRule: (r: MonitorRuleInput) => request<MonitorRule>('POST', '/monitoring/rules', r),
  updateRule: (id: string, r: MonitorRuleInput) => request<MonitorRule>('PUT', `/monitoring/rules/${id}`, r),
  deleteRule: (id: string) => request('DELETE', `/monitoring/rules/${id}`),

  channels: () => request<{ channels: NotificationChannel[]; emailConfigured: boolean }>('GET', '/monitoring/channels'),
  createChannel: (c: NotificationChannelInput) => request<NotificationChannel>('POST', '/monitoring/channels', c),
  updateChannel: (id: string, c: NotificationChannelInput) => request<NotificationChannel>('PUT', `/monitoring/channels/${id}`, c),
  deleteChannel: (id: string) => request('DELETE', `/monitoring/channels/${id}`),
  testChannel: (id: string) => request('POST', `/monitoring/channels/${id}/test`),
  patchOverview: (q: ScopeParams) => request<{ devices: PatchDeviceSummary[] }>('GET', `/patches/overview?${qs(q)}`),
  patchCatalog: (q: ScopeParams & { status: 'missing' | 'installed' }) => request<{ patches: CatalogPatch[] }>('GET', `/patches/catalog?${qs(q)}`),
  patchCatalogDevices: (q: ScopeParams & { key: string }) => request<{ devices: CatalogPatchDevice[] }>('GET', `/patches/catalog/devices?${qs(q)}`),
  setApproval: (keys: string[], state: 'approved' | 'declined' | null) => request('POST', '/patches/approvals', { keys, state }),
  patchPolicies: () => request<{ policies: PatchPolicy[] }>('GET', '/patches/policies'),
  createPatchPolicy: (p: PatchPolicyInput) => request<PatchPolicy>('POST', '/patches/policies', p),
  updatePatchPolicy: (id: string, p: PatchPolicyInput) => request<PatchPolicy>('PUT', `/patches/policies/${id}`, p),
  deletePatchPolicy: (id: string) => request('DELETE', `/patches/policies/${id}`),
  patchJobs: (q: ScopeParams & { limit?: number }) => request<{ jobs: PatchJob[] }>('GET', `/patches/jobs?${qs(q)}`),
  createPatchJobs: (body: { kind: 'scan' | 'install'; deviceIds: string[]; keys?: string[]; reboot?: boolean }) =>
    request<{ jobs: PatchJob[]; skipped: { id: string; reason: string }[] }>('POST', '/patches/jobs', body),
  installPatches: (body: ScopeParams & { keys: string[]; reboot: boolean }) =>
    request<{ jobs: PatchJob[]; skipped: { id: string; reason: string }[] }>('POST', '/patches/install-patches', body),
  devicePatches: (id: string) => request<DevicePatches>('GET', `/devices/${encodeURIComponent(id)}/patches`),
};

function qs(q: Record<string, string | number | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v));
  return p.toString();
}
