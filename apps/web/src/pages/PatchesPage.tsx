import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import clsx from 'clsx';
import { CircleArrowDown, CircleCheck, CircleHelp, CircleX, Pencil, Plus, RefreshCw, RotateCcw, Search, ThumbsDown, ThumbsUp, Trash2, Undo2 } from 'lucide-react';
import {
  api,
  type CatalogPatch,
  type DevicePatchStatus,
  type PatchCategory,
  type PatchDeviceSummary,
  type PatchJob,
  type PatchPolicy,
  type PatchPolicyInput,
  type ScopeParams,
  type Tree,
} from '../api';
import { scopeQuery, useScope } from '../lib/scope';
import { formatBytes, formatDateTime, formatRelative } from '../lib/format';
import {
  ApprovalBadge,
  CATEGORY_LABEL,
  CATEGORY_ORDER,
  CategoryLabel,
  DEVICE_STATUS,
  DEVICE_STATUS_ORDER,
  JobStatus,
  MANAGER_LABEL,
  PatchStatusBadge,
  WEEKDAYS,
  severityLabel,
  windowLabel,
} from '../lib/patches';
import { EmptyState, ErrorBox, Modal, PageHeader, Spinner, StatusDot } from '../components/ui';
import { ScopeSelect, Switch, scopeLabel } from '../components/forms';

type Tab = 'devices' | 'patches' | 'policies' | 'jobs';
const TABS: [Tab, string][] = [
  ['devices', 'Geräte'],
  ['patches', 'Patches'],
  ['policies', 'Richtlinien'],
  ['jobs', 'Aufträge'],
];

export function PatchesPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([t]) => t === params.get('tab'))?.[0] ?? 'devices') as Tab;
  const { scope } = useScope();
  const q = scopeQuery(scope);
  const overview = useQuery({ queryKey: ['patches', 'overview', q], queryFn: () => api.patchOverview(q) });
  const devices = overview.data?.devices ?? [];
  const count = (s: DevicePatchStatus) => devices.filter((d) => d.status === s).length;
  const supported = devices.filter((d) => d.status !== 'unsupported');

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Patch-Management"
        subtitle="Fehlende Updates je Gerät (Windows Update, apt, dnf), Freigaben, Wartungsfenster und Installationsaufträge"
      />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-3 border-b border-slate-200 bg-slate-50 px-6 py-3">
        <Kpi label="Aktuell" value={`${count('ok')} / ${supported.length}`} status="ok" />
        <Kpi label="Installation ausstehend" value={count('install-pending')} status="install-pending" />
        <Kpi label="Freigabe ausstehend" value={count('approval-pending')} status="approval-pending" />
        <Kpi label="Neustart ausstehend" value={devices.filter((d) => d.rebootRequired).length} status="reboot" />
        <Kpi label="Scan-Fehler / ungescannt" value={count('error') + count('not-scanned')} status="error" />
      </div>
      <div className="flex gap-1 border-b border-slate-200 bg-white px-6" role="tablist">
        {TABS.map(([t, label]) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setParams({ tab: t }, { replace: true })}
            className={clsx(
              '-mb-px border-b-2 px-3 py-2 text-[13px]',
              tab === t ? 'border-brand-600 font-semibold text-brand-800' : 'border-transparent text-slate-600 hover:text-slate-800',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {tab === 'devices' && <DevicesTab overview={overview} />}
        {tab === 'patches' && <CatalogTab q={q} />}
        {tab === 'policies' && <PoliciesTab />}
        {tab === 'jobs' && <JobsTab q={q} />}
      </div>
    </div>
  );
}

function Kpi({ label, value, status }: { label: string; value: number | string; status: DevicePatchStatus }) {
  const m = DEVICE_STATUS[status];
  return (
    <div className="panel flex items-center gap-3 px-3 py-2">
      <div className={clsx('flex size-8 items-center justify-center rounded', m.bg, m.cls)}>
        <m.Icon className="size-4" />
      </div>
      <div>
        <div className="text-lg leading-tight font-semibold text-slate-800 tabular-nums">{value}</div>
        <div className="text-xs text-slate-500">{label}</div>
      </div>
    </div>
  );
}

function useInvalidatePatches() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['patches'] });
    qc.invalidateQueries({ queryKey: ['device-patches'] });
  };
}

// ---- Geräte ------------------------------------------------------------------------

function DevicesTab({ overview }: { overview: UseQueryResult<{ devices: PatchDeviceSummary[] }> }) {
  const invalidate = useInvalidatePatches();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<DevicePatchStatus | 'all'>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [installFor, setInstallFor] = useState<string[] | null>(null);

  const all = overview.data?.devices ?? [];
  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    return all
      .filter((d) => filter === 'all' || d.status === filter)
      .filter((d) => !s || [d.name, d.os, d.customer?.name, d.site?.name].some((v) => v?.toLowerCase().includes(s)))
      .sort((a, b) => DEVICE_STATUS_ORDER.indexOf(a.status) - DEVICE_STATUS_ORDER.indexOf(b.status) || a.name.localeCompare(b.name, 'de'));
  }, [all, search, filter]);
  const selectable = list.filter((d) => d.status !== 'unsupported');
  const sel = selectable.filter((d) => selected.has(d.id));

  const scan = useMutation({
    mutationFn: (ids: string[]) => api.createPatchJobs({ kind: 'scan', deviceIds: ids }),
    onSuccess: () => {
      setSelected(new Set());
      invalidate();
    },
  });

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute top-2 left-2 size-3.5 text-slate-400" />
          <input className="input pl-7" placeholder="Gerät, Kunde, Betriebssystem …" aria-label="Geräte durchsuchen" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="input w-auto" aria-label="Nach Patch-Status filtern" value={filter} onChange={(e) => setFilter(e.target.value as DevicePatchStatus | 'all')}>
          <option value="all">Alle Zustände</option>
          {DEVICE_STATUS_ORDER.map((s) => (
            <option key={s} value={s}>
              {DEVICE_STATUS[s].label}
            </option>
          ))}
        </select>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-slate-500">{sel.length ? `${sel.length} ausgewählt` : `${list.length} ${list.length === 1 ? 'Gerät' : 'Geräte'}`}</span>
          <button className="btn" disabled={scan.isPending || !selectable.length} onClick={() => scan.mutate((sel.length ? sel : selectable).map((d) => d.id))}>
            <RefreshCw className={clsx('size-3.5', scan.isPending && 'animate-spin')} /> {sel.length ? 'Ausgewählte scannen' : 'Alle scannen'}
          </button>
          <button className="btn btn-primary" disabled={!selectable.length} onClick={() => setInstallFor((sel.length ? sel : selectable.filter((d) => d.approved > 0)).map((d) => d.id))}>
            <CircleArrowDown className="size-3.5" /> Genehmigte installieren
          </button>
        </div>
      </div>
      <div className="px-6 pt-3">
        <ErrorBox error={scan.error} />
      </div>
      {overview.isLoading ? (
        <div className="flex justify-center p-10">
          <Spinner className="size-6" />
        </div>
      ) : overview.error ? (
        <div className="p-6">
          <ErrorBox error={overview.error} />
        </div>
      ) : !list.length ? (
        <EmptyState title={all.length ? 'Keine Treffer' : 'Keine Geräte im Arbeitsbereich'} />
      ) : (
        <table className="grid-table">
          <thead>
            <tr>
              <th className="w-8">
                <input
                  type="checkbox"
                  aria-label="Alle auswählen"
                  checked={sel.length > 0 && sel.length === selectable.length}
                  onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((d) => d.id)) : new Set())}
                />
              </th>
              <th className="w-48">Status</th>
              <th>Gerät</th>
              <th>Kunde / Standort</th>
              <th className="w-24 text-right">Fehlend</th>
              <th className="w-28 text-right">davon Sicherheit</th>
              <th className="w-24 text-right">Genehmigt</th>
              <th className="w-24">Neustart</th>
              <th className="w-36">Letzter Scan</th>
              <th>Richtlinie</th>
              <th className="w-32">Auftrag</th>
            </tr>
          </thead>
          <tbody>
            {list.map((d) => (
              <tr key={d.id}>
                <td>
                  {d.status !== 'unsupported' && (
                    <input type="checkbox" aria-label={`${d.name} auswählen`} checked={selected.has(d.id)} onChange={() => toggle(d.id)} />
                  )}
                </td>
                <td>
                  <span title={d.lastScanError ?? undefined}>
                    <PatchStatusBadge status={d.status} />
                  </span>
                </td>
                <td>
                  <Link to={`/devices/${encodeURIComponent(d.id)}/patches`} className="flex items-center gap-2 font-semibold text-brand-700 hover:underline">
                    <StatusDot online={d.online} />
                    {d.name}
                  </Link>
                  <div className="truncate text-xs text-slate-500">
                    {d.os ?? '–'}
                    {d.manager && d.manager !== 'unsupported' ? ` · ${MANAGER_LABEL[d.manager]}` : ''}
                  </div>
                </td>
                <td className="text-slate-600">{d.customer ? `${d.customer.name} / ${d.site?.name}` : <span className="text-slate-400">Nicht zugeordnet</span>}</td>
                <td className="text-right tabular-nums">{d.lastScanAt ? d.missing : '–'}</td>
                <td className={clsx('text-right tabular-nums', d.security > 0 && 'font-semibold text-slate-800')}>{d.lastScanAt ? d.security : '–'}</td>
                <td className="text-right tabular-nums">{d.lastScanAt ? d.approved : '–'}</td>
                <td>
                  {d.rebootRequired ? (
                    <span className="inline-flex items-center gap-1 text-xs text-amber-800">
                      <RotateCcw className="size-3.5 text-warn" /> Erforderlich
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">–</span>
                  )}
                </td>
                <td className="text-xs text-slate-600" title={d.lastScanAt ? formatDateTime(new Date(d.lastScanAt).getTime()) : undefined}>
                  {d.lastScanAt ? formatRelative(new Date(d.lastScanAt).getTime()) : 'nie'}
                </td>
                <td className="text-xs text-slate-600">{d.policy?.name ?? <span className="text-slate-400">keine</span>}</td>
                <td className="text-xs">
                  {d.activeJob ? (
                    <span className="inline-flex items-center gap-1">
                      <JobStatus status={d.activeJob.status} /> <span className="text-slate-500">· {d.activeJob.kind === 'scan' ? 'Scan' : 'Installation'}</span>
                    </span>
                  ) : (
                    <span className="text-slate-400">–</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {installFor && (
        <InstallDialog
          title="Genehmigte Patches installieren"
          description={
            installFor.length
              ? `Auf ${installFor.length} ${installFor.length === 1 ? 'Gerät' : 'Geräten'} werden alle genehmigten, fehlenden Patches installiert. Offline-Geräte folgen, sobald sie erreichbar sind (bis 24 Stunden).`
              : 'Im Arbeitsbereich gibt es keine Geräte mit genehmigten, fehlenden Patches.'
          }
          disabled={!installFor.length}
          onClose={() => setInstallFor(null)}
          run={(reboot) => api.createPatchJobs({ kind: 'install', deviceIds: installFor, reboot })}
          onDone={() => {
            setSelected(new Set());
            invalidate();
          }}
        />
      )}
      <p className="px-6 py-3 text-xs text-slate-500">
        <CircleHelp className="mr-1 inline size-3.5" />
        Gescannt wird automatisch nach dem Intervall der Patch-Richtlinie. Ein Scan führt auf dem Gerät „apt-get update“ bzw. eine Windows-Update-Suche aus und
        erscheint im MeshCentral-Ereignisprotokoll.
      </p>
    </div>
  );
}

export function InstallDialog({
  title,
  description,
  disabled,
  run,
  onClose,
  onDone,
}: {
  title: string;
  description: string;
  disabled?: boolean;
  run: (reboot: boolean) => Promise<{ jobs: PatchJob[]; skipped: { id: string; reason: string }[] }>;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reboot, setReboot] = useState(false);
  const m = useMutation({ mutationFn: () => run(reboot), onSuccess: onDone });
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        m.isSuccess ? (
          <button className="btn btn-primary" onClick={onClose}>
            Schließen
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Abbrechen
            </button>
            <button className="btn btn-primary" disabled={disabled || m.isPending} onClick={() => m.mutate()}>
              {m.isPending && <Spinner className="text-white" />} Installation starten
            </button>
          </>
        )
      }
    >
      {m.isSuccess ? (
        <div className="space-y-2">
          <p className="flex items-center gap-2">
            <CircleCheck className="size-4 text-ok" /> {m.data.jobs.length} {m.data.jobs.length === 1 ? 'Auftrag' : 'Aufträge'} angelegt. Den Fortschritt siehst du unter „Aufträge“.
          </p>
          {m.data.skipped.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-slate-600">
              {m.data.skipped.map((s) => (
                <li key={s.id}>{s.reason}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <ErrorBox error={m.error} />
          <p>{description}</p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={reboot} onChange={(e) => setReboot(e.target.checked)} disabled={disabled} />
            Gerät neu starten, falls ein Update es verlangt
          </label>
        </div>
      )}
    </Modal>
  );
}

// ---- Patches (Katalog) --------------------------------------------------------------

function CatalogTab({ q }: { q: ScopeParams }) {
  const invalidate = useInvalidatePatches();
  const [status, setStatus] = useState<'missing' | 'installed'>('missing');
  const [category, setCategory] = useState<PatchCategory | 'all'>('all');
  const [approval, setApproval] = useState<'all' | 'pending' | 'approved' | 'declined'>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<CatalogPatch | null>(null);
  const [installing, setInstalling] = useState(false);
  const catalog = useQuery({ queryKey: ['patches', 'catalog', q, status], queryFn: () => api.patchCatalog({ ...q, status }) });

  const approvalOf = (p: CatalogPatch) =>
    p.manual?.state ?? (p.approvedDevices === p.devices ? 'approved' : p.approvedDevices === 0 ? 'pending' : 'partial');

  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (catalog.data?.patches ?? [])
      .filter((p) => category === 'all' || p.category === category)
      .filter((p) => approval === 'all' || approvalOf(p) === approval || (approval === 'pending' && approvalOf(p) === 'partial'))
      .filter((p) => !s || [p.title, p.kb, p.version].some((v) => v?.toLowerCase().includes(s)))
      .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || b.devices - a.devices || a.title.localeCompare(b.title, 'de'));
  }, [catalog.data, category, approval, search]);
  const sel = list.filter((p) => selected.has(p.key));

  const decide = useMutation({
    mutationFn: (state: 'approved' | 'declined' | null) => api.setApproval(sel.map((p) => p.key), state),
    onSuccess: () => {
      setSelected(new Set());
      invalidate();
    },
  });

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2">
        <div className="inline-flex overflow-hidden rounded border border-slate-300 bg-white">
          {(
            [
              ['missing', 'Fehlend'],
              ['installed', 'Installiert (30 Tage)'],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              onClick={() => {
                setStatus(v);
                setSelected(new Set());
              }}
              className={clsx('border-r border-slate-300 px-3 py-1.5 text-[13px] last:border-r-0', status === v ? 'bg-brand-700 font-semibold text-white' : 'text-slate-600 hover:bg-slate-50')}
            >
              {l}
            </button>
          ))}
        </div>
        <div className="relative w-56">
          <Search className="pointer-events-none absolute top-2 left-2 size-3.5 text-slate-400" />
          <input className="input pl-7" placeholder="Titel, KB, Version …" aria-label="Patches durchsuchen" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="input w-auto" aria-label="Kategorie" value={category} onChange={(e) => setCategory(e.target.value as PatchCategory | 'all')}>
          <option value="all">Alle Kategorien</option>
          {CATEGORY_ORDER.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
        {status === 'missing' && (
          <select className="input w-auto" aria-label="Freigabe" value={approval} onChange={(e) => setApproval(e.target.value as typeof approval)}>
            <option value="all">Alle Freigaben</option>
            <option value="pending">Offen</option>
            <option value="approved">Genehmigt</option>
            <option value="declined">Abgelehnt</option>
          </select>
        )}
        {status === 'missing' && (
          <div className="ml-auto flex items-center gap-2">
            <span className="text-xs text-slate-500">{sel.length ? `${sel.length} ausgewählt` : `${list.length} ${list.length === 1 ? 'Patch' : 'Patches'}`}</span>
            <button className="btn" disabled={!sel.length || decide.isPending} onClick={() => decide.mutate('approved')}>
              <ThumbsUp className="size-3.5" /> Genehmigen
            </button>
            <button className="btn" disabled={!sel.length || decide.isPending} onClick={() => decide.mutate('declined')}>
              <ThumbsDown className="size-3.5" /> Ablehnen
            </button>
            <button className="btn" disabled={!sel.some((p) => p.manual) || decide.isPending} onClick={() => decide.mutate(null)} title="Manuelle Entscheidung entfernen, Richtlinie gilt wieder">
              <Undo2 className="size-3.5" /> Zurücksetzen
            </button>
            <button className="btn btn-primary" disabled={!sel.length} onClick={() => setInstalling(true)}>
              <CircleArrowDown className="size-3.5" /> Installieren
            </button>
          </div>
        )}
      </div>
      <div className="px-6 pt-3">
        <ErrorBox error={decide.error} />
      </div>
      {catalog.isLoading ? (
        <div className="flex justify-center p-10">
          <Spinner className="size-6" />
        </div>
      ) : catalog.error ? (
        <div className="p-6">
          <ErrorBox error={catalog.error} />
        </div>
      ) : !list.length ? (
        <EmptyState icon={<CircleCheck className="size-10 text-slate-300" />} title={status === 'missing' ? 'Keine fehlenden Patches' : 'Keine Installationen in den letzten 30 Tagen'}>
          {status === 'missing' && 'Entweder sind alle Geräte aktuell oder noch nicht gescannt.'}
        </EmptyState>
      ) : (
        <table className="grid-table">
          <thead>
            <tr>
              {status === 'missing' && (
                <th className="w-8">
                  <input
                    type="checkbox"
                    aria-label="Alle auswählen"
                    checked={sel.length > 0 && sel.length === list.length}
                    onChange={(e) => setSelected(e.target.checked ? new Set(list.map((p) => p.key)) : new Set())}
                  />
                </th>
              )}
              <th>Patch</th>
              <th className="w-44">Kategorie</th>
              <th className="w-24">Schwere</th>
              <th className="w-24 text-right">Geräte</th>
              {status === 'missing' ? <th className="w-52">Freigabe</th> : <th className="w-36">Zuletzt installiert</th>}
              <th className="w-24 text-right">Größe</th>
              <th className="w-28">Veröffentlicht</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.key}>
                {status === 'missing' && (
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${p.title} auswählen`}
                      checked={selected.has(p.key)}
                      onChange={() =>
                        setSelected((s) => {
                          const n = new Set(s);
                          if (n.has(p.key)) n.delete(p.key);
                          else n.add(p.key);
                          return n;
                        })
                      }
                    />
                  </td>
                )}
                <td>
                  <button className="text-left font-semibold text-brand-700 hover:underline" onClick={() => setDetail(p)}>
                    {p.title}
                  </button>
                  <div className="text-xs text-slate-500">
                    {[p.kb, p.version && `Version ${p.version}`, MANAGER_LABEL[p.manager === 'win' ? 'windows' : p.manager] ?? p.manager].filter(Boolean).join(' · ')}
                  </div>
                </td>
                <td>
                  <CategoryLabel category={p.category} />
                </td>
                <td className="text-xs">{severityLabel(p.severity)}</td>
                <td className="text-right tabular-nums">
                  {p.devices}
                  {p.failedDevices > 0 && (
                    <span className="ml-1 inline-flex items-center gap-0.5 text-xs text-fail" title={`Installation auf ${p.failedDevices} Gerät(en) fehlgeschlagen`}>
                      <CircleX className="size-3" />
                      {p.failedDevices}
                    </span>
                  )}
                </td>
                {status === 'missing' ? (
                  <td>
                    <CatalogApproval p={p} />
                  </td>
                ) : (
                  <td className="text-xs text-slate-600">{p.lastInstalledAt ? formatDateTime(new Date(p.lastInstalledAt).getTime()) : '–'}</td>
                )}
                <td className="text-right text-xs text-slate-600 tabular-nums">{p.sizeBytes ? formatBytes(p.sizeBytes) : '–'}</td>
                <td className="text-xs text-slate-600">{p.releasedAt ? new Date(p.releasedAt).toLocaleDateString('de-DE') : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {detail && <PatchDetailDialog patch={detail} q={q} onClose={() => setDetail(null)} />}
      {installing && (
        <InstallDialog
          title="Ausgewählte Patches installieren"
          description={`${sel.length} ${sel.length === 1 ? 'Patch wird' : 'Patches werden'} auf allen Geräten im Arbeitsbereich installiert, denen ${sel.length === 1 ? 'er fehlt' : 'sie fehlen'} – unabhängig von der Freigabe.`}
          onClose={() => setInstalling(false)}
          run={(reboot) => api.installPatches({ ...q, keys: sel.map((p) => p.key), reboot })}
          onDone={() => {
            setSelected(new Set());
            invalidate();
          }}
        />
      )}
    </div>
  );
}

function CatalogApproval({ p }: { p: CatalogPatch }) {
  if (p.manual) return <ApprovalBadge approval={{ state: p.manual.state, source: 'manual' }} />;
  if (p.approvedDevices === p.devices) return <ApprovalBadge approval={{ state: 'approved', source: 'policy' }} />;
  if (p.approvedDevices === 0) return <ApprovalBadge approval={{ state: 'pending', source: null }} />;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-700" title="Je nach Richtlinie des Geräts genehmigt oder offen">
      <ThumbsUp className="size-3.5 text-ok" /> {p.approvedDevices} von {p.devices} Geräten genehmigt
    </span>
  );
}

function PatchDetailDialog({ patch, q, onClose }: { patch: CatalogPatch; q: ScopeParams; onClose: () => void }) {
  const devices = useQuery({ queryKey: ['patches', 'catalog-devices', q, patch.key], queryFn: () => api.patchCatalogDevices({ ...q, key: patch.key }) });
  return (
    <Modal title="Patch-Details" onClose={onClose} width="max-w-3xl">
      <div className="space-y-3">
        <div>
          <div className="font-semibold text-slate-800">{patch.title}</div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
            <CategoryLabel category={patch.category} />
            {patch.kb && <span>{patch.kb}</span>}
            {patch.version && <span>Version {patch.version}</span>}
            {patch.severity && <span>Schwere: {severityLabel(patch.severity)}</span>}
            {patch.manual && (
              <span>
                {patch.manual.state === 'approved' ? 'Genehmigt' : 'Abgelehnt'} von {patch.manual.by ?? '–'} am {formatDateTime(new Date(patch.manual.at).getTime())}
              </span>
            )}
          </div>
        </div>
        {devices.isLoading ? (
          <Spinner />
        ) : (
          <div className="max-h-[50vh] overflow-auto rounded border border-slate-200">
            <table className="grid-table">
              <thead>
                <tr>
                  <th>Gerät</th>
                  <th>Kunde / Standort</th>
                  <th className="w-28">Status</th>
                  <th className="w-44">Freigabe</th>
                </tr>
              </thead>
              <tbody>
                {devices.data?.devices.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <Link to={`/devices/${encodeURIComponent(d.id)}/patches`} className="flex items-center gap-2 font-semibold text-brand-700 hover:underline">
                        <StatusDot online={d.online} /> {d.name}
                      </Link>
                    </td>
                    <td className="text-xs text-slate-600">{d.customer ? `${d.customer} / ${d.site}` : 'Nicht zugeordnet'}</td>
                    <td className="text-xs">
                      {d.status === 'installed' ? (
                        <span className="inline-flex items-center gap-1">
                          <CircleCheck className="size-3.5 text-ok" /> Installiert
                        </span>
                      ) : d.lastError ? (
                        <span className="inline-flex items-center gap-1" title={d.lastError}>
                          <CircleX className="size-3.5 text-fail" /> Fehlgeschlagen
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <CircleArrowDown className="size-3.5 text-warn" /> Fehlt
                        </span>
                      )}
                    </td>
                    <td>{d.status === 'missing' ? <ApprovalBadge approval={d.approval} /> : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ---- Richtlinien --------------------------------------------------------------------

function PoliciesTab() {
  const invalidate = useInvalidatePatches();
  const qc = useQueryClient();
  const policies = useQuery({ queryKey: ['patches', 'policies'], queryFn: api.patchPolicies });
  const tree = useQuery({ queryKey: ['tree'], queryFn: api.tree });
  const [dialog, setDialog] = useState<PatchPolicy | 'new' | null>(null);
  const refresh = () => {
    invalidate();
    qc.invalidateQueries({ queryKey: ['patches', 'policies'] });
  };
  const toggle = useMutation({ mutationFn: (p: PatchPolicy) => api.updatePatchPolicy(p.id, { ...strip(p), enabled: !p.enabled }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api.deletePatchPolicy(id), onSuccess: refresh });

  return (
    <div className="space-y-4 p-6">
      <ErrorBox error={toggle.error ?? remove.error} />
      <div className="panel">
        <div className="panel-header">
          <span>Patch-Richtlinien</span>
          <button className="btn btn-sm btn-primary" onClick={() => setDialog('new')}>
            <Plus className="size-3" /> Richtlinie anlegen
          </button>
        </div>
        {policies.isLoading ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : (
          <table className="grid-table">
            <thead>
              <tr>
                <th className="w-16">Aktiv</th>
                <th>Name</th>
                <th>Gilt für</th>
                <th>Automatisch genehmigt</th>
                <th className="w-24">Scan</th>
                <th>Wartungsfenster</th>
                <th className="w-28">Neustart</th>
                <th className="w-36">Nächstes Fenster</th>
                <th className="w-24 text-right">Aktionen</th>
              </tr>
            </thead>
            <tbody>
              {policies.data?.policies.map((p) => {
                const sc = scopeLabel(p, tree.data);
                return (
                  <tr key={p.id} className={clsx(!p.enabled && 'text-slate-400')}>
                    <td>
                      <Switch checked={p.enabled} onChange={() => toggle.mutate(p)} label={`Richtlinie ${p.name} ${p.enabled ? 'deaktivieren' : 'aktivieren'}`} />
                    </td>
                    <td className="font-semibold">{p.name}</td>
                    <td>
                      <span className="inline-flex items-center gap-1.5">
                        <sc.icon className="size-3.5 text-slate-400" />
                        {sc.text}
                      </span>
                    </td>
                    <td className="text-xs">{p.autoApprove.length ? CATEGORY_ORDER.filter((c) => p.autoApprove.includes(c)).map((c) => CATEGORY_LABEL[c]).join(', ') : 'nichts (nur manuell)'}</td>
                    <td className="text-xs tabular-nums">alle {p.scanIntervalHours} h</td>
                    <td className="text-xs">{windowLabel(p)}</td>
                    <td className="text-xs">{p.rebootMode === 'if-required' ? 'Falls nötig' : 'Nie'}</td>
                    <td className="text-xs">{p.nextWindow ? formatDateTime(new Date(p.nextWindow).getTime()) : '–'}</td>
                    <td className="text-right whitespace-nowrap">
                      <button className="btn btn-sm" onClick={() => setDialog(p)} title="Bearbeiten" aria-label={`${p.name} bearbeiten`}>
                        <Pencil className="size-3" />
                      </button>{' '}
                      <button
                        className="btn btn-sm"
                        title="Löschen"
                        aria-label={`${p.name} löschen`}
                        onClick={() => confirm(`Richtlinie „${p.name}“ löschen?`) && remove.mutate(p.id)}
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <p className="text-xs text-slate-500">
        Für jedes Gerät gilt genau eine Richtlinie: die des Standorts, sonst die des Kunden, sonst die der Service-Organisation. Im Wartungsfenster werden alle genehmigten
        fehlenden Patches einmal installiert. Zeiten gelten in der Zeitzone des Servers. Manuelle Freigaben und Ablehnungen unter „Patches“ haben Vorrang vor der automatischen
        Genehmigung.
      </p>
      {dialog && <PolicyDialog policy={dialog === 'new' ? null : dialog} tree={tree.data} onClose={() => setDialog(null)} onSaved={refresh} />}
    </div>
  );
}

const strip = (p: PatchPolicy): PatchPolicyInput => {
  const { id: _id, nextWindow: _n, ...rest } = p;
  return {
    name: rest.name,
    enabled: rest.enabled,
    customerId: rest.customerId,
    siteId: rest.siteId,
    autoApprove: rest.autoApprove,
    scanIntervalHours: rest.scanIntervalHours,
    installDays: rest.installDays,
    installTime: rest.installTime,
    windowHours: rest.windowHours,
    rebootMode: rest.rebootMode,
  };
};

function PolicyDialog({ policy, tree, onClose, onSaved }: { policy: PatchPolicy | null; tree: Tree | undefined; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<PatchPolicyInput>(
    policy
      ? strip(policy)
      : {
          name: '',
          enabled: true,
          customerId: null,
          siteId: null,
          autoApprove: ['security', 'critical', 'definition'],
          scanIntervalHours: 12,
          installDays: [],
          installTime: '03:00',
          windowHours: 3,
          rebootMode: 'if-required',
        },
  );
  const set = <K extends keyof PatchPolicyInput>(k: K, v: PatchPolicyInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: () => (policy ? api.updatePatchPolicy(policy.id, form) : api.createPatchPolicy(form)),
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });
  const toggleIn = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <Modal
      title={policy ? 'Richtlinie bearbeiten' : 'Neue Patch-Richtlinie'}
      onClose={onClose}
      width="max-w-2xl"
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn btn-primary" disabled={!form.name.trim() || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Spinner className="text-white" />} Speichern
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <ErrorBox error={save.error} />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="pp-name">
              Name
            </label>
            <input id="pp-name" className="input" autoFocus value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="z. B. Server Musterfirma" />
          </div>
          <div>
            <label className="label" htmlFor="pp-scope">
              Gilt für
            </label>
            <ScopeSelect id="pp-scope" value={form} tree={tree} onChange={(v) => setForm((f) => ({ ...f, ...v }))} />
          </div>
        </div>

        <fieldset>
          <legend className="label">Automatisch genehmigen</legend>
          <div className="grid grid-cols-3 gap-x-3 gap-y-1">
            {CATEGORY_ORDER.map((c) => (
              <label key={c} className="flex items-center gap-2">
                <input type="checkbox" checked={form.autoApprove.includes(c)} onChange={() => set('autoApprove', toggleIn(form.autoApprove, c))} />
                {CATEGORY_LABEL[c]}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">Linux-Pakete aus Sicherheitsquellen zählen als Sicherheitsupdate, alle übrigen als Update.</p>
        </fieldset>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="label" htmlFor="pp-scan">
              Scan alle (Stunden)
            </label>
            <input id="pp-scan" className="input" type="number" min={1} max={168} value={form.scanIntervalHours} onChange={(e) => set('scanIntervalHours', Number(e.target.value))} />
          </div>
          <div>
            <label className="label" htmlFor="pp-time">
              Fenster beginnt um
            </label>
            <input id="pp-time" className="input" type="time" value={form.installTime} onChange={(e) => set('installTime', e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="pp-hours">
              Dauer (Stunden)
            </label>
            <input id="pp-hours" className="input" type="number" min={1} max={24} value={form.windowHours} onChange={(e) => set('windowHours', Number(e.target.value))} />
          </div>
        </div>

        <fieldset>
          <legend className="label">Wartungsfenster an diesen Tagen (automatische Installation)</legend>
          <div className="flex flex-wrap gap-1">
            {WEEKDAYS.map(([d, l]) => (
              <button
                key={d}
                type="button"
                aria-pressed={form.installDays.includes(d)}
                onClick={() => set('installDays', toggleIn(form.installDays, d))}
                className={clsx('w-10 rounded border px-2 py-1 text-[13px]', form.installDays.includes(d) ? 'border-brand-700 bg-brand-700 font-semibold text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50')}
              >
                {l}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">{form.installDays.length ? windowLabel(form) : 'Kein Tag gewählt: Patches werden nur gesucht und manuell installiert.'}</p>
        </fieldset>

        <div>
          <label className="label" htmlFor="pp-reboot">
            Neustart nach automatischer Installation
          </label>
          <select id="pp-reboot" className="input w-auto" value={form.rebootMode} onChange={(e) => set('rebootMode', e.target.value as PatchPolicyInput['rebootMode'])}>
            <option value="if-required">Falls ein Update es verlangt</option>
            <option value="never">Nie (Neustart bleibt ausstehend)</option>
          </select>
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Richtlinie aktiv
        </label>
      </div>
    </Modal>
  );
}

// ---- Aufträge -------------------------------------------------------------------------

function JobsTab({ q }: { q: ScopeParams }) {
  const jobs = useQuery({ queryKey: ['patches', 'jobs', q], queryFn: () => api.patchJobs(q) });
  if (jobs.isLoading)
    return (
      <div className="flex justify-center p-10">
        <Spinner className="size-6" />
      </div>
    );
  if (jobs.error)
    return (
      <div className="p-6">
        <ErrorBox error={jobs.error} />
      </div>
    );
  if (!jobs.data?.jobs.length) return <EmptyState title="Noch keine Aufträge" />;
  return <JobTable jobs={jobs.data.jobs} showDevice />;
}

export function JobTable({ jobs, showDevice }: { jobs: PatchJob[]; showDevice?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <table className="grid-table">
      <thead>
        <tr>
          <th className="w-36">Status</th>
          {showDevice && <th>Gerät</th>}
          <th className="w-28">Art</th>
          <th className="w-40">Auslöser</th>
          <th>Ergebnis</th>
          <th className="w-36">Angelegt</th>
          <th className="w-20 text-right">Dauer</th>
        </tr>
      </thead>
      <tbody>
        {jobs.map((j) => {
          const dur = j.startedAt && j.finishedAt ? Math.round((new Date(j.finishedAt).getTime() - new Date(j.startedAt).getTime()) / 1000) : null;
          const expandable = j.items.length > 0;
          return [
            <tr key={j.id} className={clsx(expandable && 'cursor-pointer')} onClick={() => expandable && setOpen(open === j.id ? null : j.id)}>
              <td>
                <JobStatus status={j.status} />
              </td>
              {showDevice && (
                <td>
                  <Link to={`/devices/${encodeURIComponent(j.deviceId)}/patches`} className="font-semibold text-brand-700 hover:underline" onClick={(e) => e.stopPropagation()}>
                    {j.deviceName}
                  </Link>
                </td>
              )}
              <td>{j.kind === 'scan' ? 'Scan' : 'Installation'}</td>
              <td className="text-xs text-slate-600">{j.trigger === 'schedule' ? 'Zeitplan' : `Manuell · ${j.requestedBy ?? '–'}`}</td>
              <td className="text-xs">
                {j.message ?? (j.status === 'queued' ? 'Wartet auf das Gerät' : '…')}
                {expandable && <span className="ml-2 text-brand-600">{open === j.id ? 'Details ausblenden' : `${j.items.length} ${j.items.length === 1 ? 'Patch' : 'Patches'} anzeigen`}</span>}
              </td>
              <td className="text-xs text-slate-600">{formatDateTime(new Date(j.createdAt).getTime())}</td>
              <td className="text-right text-xs text-slate-600 tabular-nums">{dur == null ? '–' : dur < 120 ? `${dur} s` : `${Math.round(dur / 60)} min`}</td>
            </tr>,
            open === j.id && (
              <tr key={`${j.id}-d`} className="bg-slate-50">
                <td colSpan={showDevice ? 7 : 6} className="px-6">
                  <ul className="space-y-0.5 py-1 text-xs">
                    {j.items.map((it) => (
                      <li key={it.key} className="flex items-center gap-2">
                        {it.result === 'installed' ? (
                          <CircleCheck className="size-3.5 shrink-0 text-ok" aria-label="Installiert" />
                        ) : it.result === 'failed' ? (
                          <CircleX className="size-3.5 shrink-0 text-fail" aria-label="Fehlgeschlagen" />
                        ) : (
                          <CircleHelp className="size-3.5 shrink-0 text-off" aria-label="Kein Ergebnis" />
                        )}
                        <span>{it.title}</span>
                        {it.error && <span className="text-fail">– {it.error}</span>}
                      </li>
                    ))}
                  </ul>
                </td>
              </tr>
            ),
          ];
        })}
      </tbody>
    </table>
  );
}
