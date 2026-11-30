import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Check, CircleCheck, RefreshCw, Search } from 'lucide-react';
import { api, type Alert, type Severity } from '../api';
import { scopeQuery, useScope } from '../lib/scope';
import { formatDateTime, formatRelative } from '../lib/format';
import { EmptyState, ErrorBox, PageHeader, Spinner, StateBadge, StateIcon } from '../components/ui';

type Tab = 'open' | 'resolved';

const CHECK_LABEL = { offline: 'Agent offline', cpu: 'CPU', memory: 'Arbeitsspeicher', disk: 'Laufwerk' } as const;

/** "Aktive Probleme": offene Alarme im Arbeitsbereich, plus Verlauf behobener Alarme. */
export function AlertsPage() {
  const { scope } = useScope();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('open');
  const [severity, setSeverity] = useState<Severity | 'all'>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const q = { ...scopeQuery(scope), status: tab, days: 7 } as const;
  const alerts = useQuery({ queryKey: ['alerts', q], queryFn: () => api.alerts(q) });

  const ack = useMutation({
    mutationFn: (ids: string[]) => api.acknowledge(ids),
    onSuccess: () => {
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ['alerts'] });
    },
  });

  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (alerts.data?.alerts ?? [])
      .filter((a) => severity === 'all' || a.severity === severity)
      .filter((a) => !s || [a.deviceName, a.ruleName, a.message, a.customer?.name, a.site?.name].some((v) => v?.toLowerCase().includes(s)))
      .sort((a, b) => (a.severity === b.severity ? b.startedAt.localeCompare(a.startedAt) : a.severity === 'failed' ? -1 : 1));
  }, [alerts.data, severity, search]);

  const all = alerts.data?.alerts ?? [];
  const failed = all.filter((a) => a.severity === 'failed').length;
  const acknowledgeable = list.filter((a) => a.status === 'active');

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Aktive Probleme"
        subtitle={tab === 'open' ? `${all.length} offene Alarme · ${failed} Fehler · ${all.length - failed} Warnungen` : 'Behobene Alarme der letzten 7 Tage'}
        actions={
          <>
            {tab === 'open' && selected.size > 0 && (
              <button className="btn btn-primary" disabled={ack.isPending} onClick={() => ack.mutate([...selected])}>
                <Check className="size-3.5" /> {selected.size} bestätigen
              </button>
            )}
            <button className="btn" onClick={() => alerts.refetch()} disabled={alerts.isFetching}>
              <RefreshCw className={clsx('size-3.5', alerts.isFetching && 'animate-spin')} /> Aktualisieren
            </button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2">
        <div className="inline-flex overflow-hidden rounded border border-slate-300 bg-white">
          {(
            [
              ['open', 'Offen'],
              ['resolved', 'Behoben'],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              onClick={() => {
                setTab(v);
                setSelected(new Set());
              }}
              className={clsx('border-r border-slate-300 px-3 py-1.5 last:border-r-0', tab === v ? 'bg-brand-700 font-semibold text-white' : 'text-slate-600 hover:bg-slate-50')}
            >
              {label}
            </button>
          ))}
        </div>
        <select className="input w-auto" value={severity} onChange={(e) => setSeverity(e.target.value as Severity | 'all')}>
          <option value="all">Alle Schweregrade</option>
          <option value="failed">Nur Fehler</option>
          <option value="warning">Nur Warnungen</option>
        </select>
        <div className="relative w-72">
          <Search className="pointer-events-none absolute top-2 left-2 size-3.5 text-slate-400" />
          <input className="input pl-7" placeholder="Gerät, Prüfung, Kunde …" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <span className="ml-auto text-xs text-slate-500">{list.length} angezeigt</span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-white">
        <div className="px-6 pt-3">
          <ErrorBox error={ack.error} />
        </div>
        {alerts.isLoading ? (
          <div className="flex justify-center p-10">
            <Spinner className="size-6" />
          </div>
        ) : alerts.error ? (
          <div className="p-6">
            <ErrorBox error={alerts.error} />
          </div>
        ) : list.length === 0 ? (
          <EmptyState icon={<CircleCheck className="size-10 text-ok" />} title={tab === 'open' ? 'Keine offenen Probleme' : 'Keine behobenen Alarme'}>
            {tab === 'open' ? 'Alle überwachten Geräte in diesem Bereich sind im Normalbereich.' : 'In den letzten 7 Tagen wurde kein Alarm behoben.'}
          </EmptyState>
        ) : (
          <table className="grid-table">
            <thead>
              <tr>
                {tab === 'open' && (
                  <th className="w-8">
                    <input
                      type="checkbox"
                      aria-label="Alle bestätigbaren auswählen"
                      checked={acknowledgeable.length > 0 && acknowledgeable.every((a) => selected.has(a.id))}
                      onChange={(e) => setSelected(e.target.checked ? new Set(acknowledgeable.map((a) => a.id)) : new Set())}
                    />
                  </th>
                )}
                <th className="w-28">Schwere</th>
                <th>Gerät</th>
                <th>Kunde / Standort</th>
                <th>Prüfung</th>
                <th>Meldung</th>
                <th className="w-32">{tab === 'open' ? 'Seit' : 'Dauer'}</th>
                <th className="w-40">Status</th>
              </tr>
            </thead>
            <tbody>
              {list.map((a) => (
                <AlertRow key={a.id} alert={a} tab={tab} selected={selected.has(a.id)} onSelect={(v) => setSelected((s) => toggle(s, a.id, v))} onAck={() => ack.mutate([a.id])} />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function toggle(s: Set<string>, id: string, on: boolean) {
  const n = new Set(s);
  if (on) n.add(id);
  else n.delete(id);
  return n;
}

function duration(from: string, to: string | null) {
  const ms = new Date(to ?? Date.now()).getTime() - new Date(from).getTime();
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h ${min % 60} min`;
  return `${Math.floor(min / 1440)} d ${Math.floor((min % 1440) / 60)} h`;
}

function AlertRow({ alert: a, tab, selected, onSelect, onAck }: { alert: Alert; tab: Tab; selected: boolean; onSelect: (v: boolean) => void; onAck: () => void }) {
  return (
    <tr className={clsx(a.status === 'acknowledged' && 'text-slate-500')}>
      {tab === 'open' && (
        <td>
          <input type="checkbox" aria-label="Auswählen" disabled={a.status !== 'active'} checked={selected} onChange={(e) => onSelect(e.target.checked)} />
        </td>
      )}
      <td>{tab === 'resolved' ? <StateBadge state="ok" label="Behoben" /> : <StateBadge state={a.severity} />}</td>
      <td className="font-semibold">
        {a.deviceExists ? (
          <Link to={`/devices/${encodeURIComponent(a.deviceId)}/monitoring`} className="text-brand-700 hover:underline">
            {a.deviceName}
          </Link>
        ) : (
          <span title="Gerät existiert nicht mehr">{a.deviceName}</span>
        )}
      </td>
      <td>{a.customer ? `${a.customer.name} / ${a.site?.name}` : <span className="text-slate-400 italic">nicht zugeordnet</span>}</td>
      <td>
        <span className="inline-flex items-center gap-1.5">
          {tab === 'resolved' && <StateIcon state={a.severity} className="size-3.5" title={`War: ${a.severity === 'failed' ? 'Fehler' : 'Warnung'}`} />}
          {a.ruleName}
          <span className="text-xs text-slate-400">({CHECK_LABEL[a.checkType]})</span>
        </span>
      </td>
      <td className="max-w-96 truncate" title={a.message}>
        {a.message}
      </td>
      <td className="whitespace-nowrap tabular-nums" title={formatDateTime(new Date(a.startedAt).getTime())}>
        {tab === 'open' ? formatRelative(new Date(a.startedAt).getTime()) : duration(a.startedAt, a.resolvedAt)}
      </td>
      <td className="whitespace-nowrap">
        {a.status === 'active' && (
          <button className="btn btn-sm" onClick={onAck} title="Alarm als gesehen markieren">
            <Check className="size-3" /> Bestätigen
          </button>
        )}
        {a.status === 'acknowledged' && (
          <span className="text-xs" title={formatDateTime(a.acknowledgedAt ? new Date(a.acknowledgedAt).getTime() : null)}>
            bestätigt von {a.acknowledgedBy}
          </span>
        )}
        {a.status === 'resolved' && <span className="text-xs">{formatRelative(a.resolvedAt ? new Date(a.resolvedAt).getTime() : null)}</span>}
      </td>
    </tr>
  );
}
