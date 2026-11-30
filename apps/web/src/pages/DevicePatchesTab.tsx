import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronDown, ChevronRight, CircleArrowDown, CircleCheck, CircleX, RefreshCw, RotateCcw, ThumbsDown, ThumbsUp, Undo2 } from 'lucide-react';
import { api } from '../api';
import { formatBytes, formatDateTime, formatRelative } from '../lib/format';
import { ApprovalBadge, CATEGORY_ORDER, CategoryLabel, MANAGER_LABEL, PatchStatusBadge, severityLabel, windowLabel } from '../lib/patches';
import { EmptyState, ErrorBox, Spinner } from '../components/ui';
import { InstallDialog, JobTable } from './PatchesPage';

export function DevicePatchesTab({ deviceId, online }: { deviceId: string; online: boolean }) {
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['device-patches', deviceId], queryFn: () => api.devicePatches(deviceId) });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [install, setInstall] = useState<'approved' | 'selected' | null>(null);
  const [showInstalled, setShowInstalled] = useState(false);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['device-patches', deviceId] });
    qc.invalidateQueries({ queryKey: ['patches'] });
  };
  const scan = useMutation({ mutationFn: () => api.createPatchJobs({ kind: 'scan', deviceIds: [deviceId] }), onSuccess: invalidate });
  const decide = useMutation({
    mutationFn: ({ keys, state }: { keys: string[]; state: 'approved' | 'declined' | null }) => api.setApproval(keys, state),
    onSuccess: () => {
      setSelected(new Set());
      invalidate();
    },
  });

  const missing = useMemo(
    () =>
      (data.data?.patches ?? [])
        .filter((p) => p.status === 'missing')
        .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || a.title.localeCompare(b.title, 'de')),
    [data.data],
  );
  const installed = useMemo(
    () => (data.data?.patches ?? []).filter((p) => p.status === 'installed').sort((a, b) => (b.installedAt ?? '').localeCompare(a.installedAt ?? '')),
    [data.data],
  );

  if (data.isLoading)
    return (
      <div className="flex justify-center p-10">
        <Spinner className="size-6" />
      </div>
    );
  if (data.error)
    return (
      <div className="p-6">
        <ErrorBox error={data.error} />
      </div>
    );
  const { summary: s, policy, jobs } = data.data!;
  const busy = !!s.activeJob;
  const sel = missing.filter((p) => selected.has(p.key));

  if (s.status === 'unsupported')
    return (
      <EmptyState title="Patch-Management nicht unterstützt">
        Unterstützt werden Windows (Windows Update) sowie Linux mit apt oder dnf.
      </EmptyState>
    );

  return (
    <div className="space-y-5 p-6">
      <ErrorBox error={scan.error ?? decide.error} />

      <div className="panel">
        <div className="panel-header">
          <span>Patch-Status</span>
          <div className="flex gap-2">
            <button className="btn btn-sm" disabled={!online || busy || scan.isPending} onClick={() => scan.mutate()} title={online ? undefined : 'Gerät ist offline'}>
              <RefreshCw className={clsx('size-3', (scan.isPending || s.activeJob?.kind === 'scan') && 'animate-spin')} /> Jetzt scannen
            </button>
            <button className="btn btn-sm btn-primary" disabled={!s.approved || busy} onClick={() => setInstall('approved')}>
              <CircleArrowDown className="size-3" /> Genehmigte installieren ({s.approved})
            </button>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-[13px] lg:grid-cols-4">
          <Item label="Zustand">
            <PatchStatusBadge status={s.status} />
          </Item>
          <Item label="Fehlende Patches">
            <span className="tabular-nums">
              {s.lastScanAt ? (
                <>
                  {s.missing} · davon {s.security} Sicherheit · {s.approved} genehmigt
                  {s.declined > 0 && ` · ${s.declined} abgelehnt`}
                </>
              ) : (
                '–'
              )}
            </span>
          </Item>
          <Item label="Neustart">
            {s.rebootRequired ? (
              <span className="inline-flex items-center gap-1 text-amber-800">
                <RotateCcw className="size-3.5 text-warn" /> Erforderlich
              </span>
            ) : (
              'Nicht erforderlich'
            )}
          </Item>
          <Item label="Letzter Scan">
            {s.lastScanAt ? `${formatRelative(new Date(s.lastScanAt).getTime())} · ${MANAGER_LABEL[s.manager ?? ''] ?? ''}` : 'Noch nicht gescannt'}
          </Item>
          <Item label="Richtlinie">{policy ? policy.name : 'Keine aktive Richtlinie'}</Item>
          <Item label="Wartungsfenster">{policy ? windowLabel(policy) : '–'}</Item>
          <Item label="Nächstes Fenster">{s.nextWindow ? formatDateTime(new Date(s.nextWindow).getTime()) : '–'}</Item>
          <Item label="Letzte Installation">{s.lastInstallAt ? formatDateTime(new Date(s.lastInstallAt).getTime()) : '–'}</Item>
        </dl>
        {s.lastScanError && (
          <div className="mx-4 mb-4 flex items-start gap-2 rounded border border-fail/30 bg-fail/5 px-3 py-2 text-[13px]">
            <CircleX className="mt-0.5 size-4 shrink-0 text-fail" />
            <div>
              <div className="font-semibold text-fail">Letzter Scan fehlgeschlagen</div>
              <div className="text-slate-700">{s.lastScanError}</div>
            </div>
          </div>
        )}
      </div>

      <div className="panel">
        <div className="panel-header">
          <span>Fehlende Patches ({missing.length})</span>
          {sel.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-xs font-normal text-slate-500">{sel.length} ausgewählt</span>
              <button className="btn btn-sm" disabled={decide.isPending} onClick={() => decide.mutate({ keys: sel.map((p) => p.key), state: 'approved' })}>
                <ThumbsUp className="size-3" /> Genehmigen
              </button>
              <button className="btn btn-sm" disabled={decide.isPending} onClick={() => decide.mutate({ keys: sel.map((p) => p.key), state: 'declined' })}>
                <ThumbsDown className="size-3" /> Ablehnen
              </button>
              <button
                className="btn btn-sm"
                disabled={decide.isPending || !sel.some((p) => p.approval.source === 'manual')}
                onClick={() => decide.mutate({ keys: sel.map((p) => p.key), state: null })}
                title="Manuelle Entscheidung entfernen"
              >
                <Undo2 className="size-3" /> Zurücksetzen
              </button>
              <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => setInstall('selected')}>
                <CircleArrowDown className="size-3" /> Installieren
              </button>
            </div>
          )}
        </div>
        {!missing.length ? (
          <div className="flex items-center justify-center gap-2 p-6 text-slate-500">
            <CircleCheck className="size-4 text-ok" /> {s.lastScanAt ? 'Keine fehlenden Patches' : 'Noch kein Scan-Ergebnis'}
          </div>
        ) : (
          <table className="grid-table">
            <thead>
              <tr>
                <th className="w-8">
                  <input
                    type="checkbox"
                    aria-label="Alle auswählen"
                    checked={sel.length === missing.length}
                    onChange={(e) => setSelected(e.target.checked ? new Set(missing.map((p) => p.key)) : new Set())}
                  />
                </th>
                <th>Patch</th>
                <th className="w-44">Kategorie</th>
                <th className="w-24">Schwere</th>
                <th className="w-48">Freigabe</th>
                <th className="w-24 text-right">Größe</th>
                <th className="w-32">Gefunden</th>
              </tr>
            </thead>
            <tbody>
              {missing.map((p) => (
                <tr key={p.key}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${p.title} auswählen`}
                      checked={selected.has(p.key)}
                      onChange={() =>
                        setSelected((x) => {
                          const n = new Set(x);
                          if (n.has(p.key)) n.delete(p.key);
                          else n.add(p.key);
                          return n;
                        })
                      }
                    />
                  </td>
                  <td>
                    <div className="font-semibold text-slate-800">{p.title}</div>
                    <div className="text-xs text-slate-500">
                      {[p.kb, p.fromVersion && p.version ? `${p.fromVersion} → ${p.version}` : p.version].filter(Boolean).join(' · ')}
                    </div>
                    {p.lastError && (
                      <div className="mt-0.5 flex items-center gap-1 text-xs text-fail">
                        <CircleX className="size-3" /> Installation fehlgeschlagen: {p.lastError}
                      </div>
                    )}
                  </td>
                  <td>
                    <CategoryLabel category={p.category} />
                  </td>
                  <td className="text-xs">{severityLabel(p.severity)}</td>
                  <td>
                    <ApprovalBadge approval={p.approval} />
                  </td>
                  <td className="text-right text-xs text-slate-600 tabular-nums">{p.sizeBytes ? formatBytes(p.sizeBytes) : '–'}</td>
                  <td className="text-xs text-slate-600">{formatRelative(new Date(p.firstSeenAt).getTime())}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel">
        <button className="panel-header w-full text-left" onClick={() => setShowInstalled((v) => !v)} aria-expanded={showInstalled}>
          <span className="flex items-center gap-1">
            {showInstalled ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />} Installiert in den letzten 90 Tagen ({installed.length})
          </span>
        </button>
        {showInstalled &&
          (installed.length ? (
            <table className="grid-table">
              <thead>
                <tr>
                  <th>Patch</th>
                  <th className="w-44">Kategorie</th>
                  <th className="w-40">Installiert</th>
                </tr>
              </thead>
              <tbody>
                {installed.map((p) => (
                  <tr key={p.key}>
                    <td>
                      <div className="font-semibold text-slate-800">{p.title}</div>
                      <div className="text-xs text-slate-500">{[p.kb, p.version].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td>
                      <CategoryLabel category={p.category} />
                    </td>
                    <td className="text-xs text-slate-600">{p.installedAt ? formatDateTime(new Date(p.installedAt).getTime()) : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="p-4 text-center text-slate-500">Keine Einträge</div>
          ))}
      </div>

      <div className="panel">
        <div className="panel-header">
          <span>Aufträge</span>
        </div>
        {jobs.length ? <JobTable jobs={jobs} /> : <div className="p-4 text-center text-slate-500">Noch keine Aufträge</div>}
      </div>

      {install && (
        <InstallDialog
          title={install === 'approved' ? 'Genehmigte Patches installieren' : 'Ausgewählte Patches installieren'}
          description={
            install === 'approved'
              ? `${s.approved} genehmigte ${s.approved === 1 ? 'Patch wird' : 'Patches werden'} installiert.`
              : `${sel.length} ausgewählte ${sel.length === 1 ? 'Patch wird' : 'Patches werden'} installiert – auch wenn sie nicht genehmigt sind.`
          }
          onClose={() => setInstall(null)}
          run={(reboot) => api.createPatchJobs({ kind: 'install', deviceIds: [deviceId], keys: install === 'selected' ? sel.map((p) => p.key) : undefined, reboot })}
          onDone={() => {
            setSelected(new Set());
            invalidate();
          }}
        />
      )}
    </div>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}
