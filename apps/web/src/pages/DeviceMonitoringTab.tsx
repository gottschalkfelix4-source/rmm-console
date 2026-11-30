import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { RefreshCw, Settings } from 'lucide-react';
import { api, type DeviceCheck } from '../api';
import { formatBytes, formatDateTime, formatRelative } from '../lib/format';
import { MetricsChart, MetricsTable } from '../components/MetricsChart';
import { ErrorBox, Spinner, StateBadge, StateIcon } from '../components/ui';

const RANGES = [
  { hours: 1, label: '1 h' },
  { hours: 24, label: '24 h' },
  { hours: 168, label: '7 Tage' },
];

const unit = (c: DeviceCheck) => (c.checkType === 'offline' ? ' min' : ' %');
const thresholds = (c: DeviceCheck) =>
  [c.warnThreshold != null && `Warnung ≥ ${c.warnThreshold}${unit(c)}`, c.failThreshold != null && `Fehler ≥ ${c.failThreshold}${unit(c)}`]
    .filter(Boolean)
    .join(' · ') + (c.durationMinutes && (c.checkType === 'cpu' || c.checkType === 'memory') ? ` · über ${c.durationMinutes} min` : '');

export function DeviceMonitoringTab({ deviceId, online }: { deviceId: string; online: boolean }) {
  const qc = useQueryClient();
  const [hours, setHours] = useState(24);
  const [asTable, setAsTable] = useState(false);

  const mon = useQuery({ queryKey: ['device-monitoring', deviceId], queryFn: () => api.deviceMonitoring(deviceId), refetchInterval: 60_000 });
  const metrics = useQuery({
    queryKey: ['device-metrics', deviceId, hours],
    queryFn: () => api.deviceMetrics(deviceId, hours),
    refetchInterval: 60_000,
  });
  const history = useQuery({ queryKey: ['alerts', { device: deviceId, status: 'all' }], queryFn: () => api.alerts({ device: deviceId, status: 'all', days: 30 }) });

  const checkNow = useMutation({
    mutationFn: () => api.checkNow(deviceId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['device-monitoring', deviceId] });
      qc.invalidateQueries({ queryKey: ['device-metrics', deviceId] });
    },
  });

  if (mon.isLoading) {
    return (
      <div className="flex justify-center p-10">
        <Spinner className="size-6" />
      </div>
    );
  }
  if (mon.error || !mon.data) return <div className="p-6"><ErrorBox error={mon.error} /></div>;
  const { checks, disks } = mon.data;

  return (
    <div className="space-y-5 p-6">
      <ErrorBox error={checkNow.error} />

      {/* Prüfungen */}
      <div className="panel">
        <div className="panel-header">
          <span>Prüfungen</span>
          <div className="flex items-center gap-2">
            <Link to="/monitoring" className="btn btn-sm">
              <Settings className="size-3" /> Regeln
            </Link>
            <button className="btn btn-sm" disabled={!online || checkNow.isPending} onClick={() => checkNow.mutate()} title={online ? 'CPU, RAM und Laufwerke sofort messen' : 'Gerät offline'}>
              <RefreshCw className={clsx('size-3', checkNow.isPending && 'animate-spin')} /> Jetzt prüfen
            </button>
          </div>
        </div>
        {checks.length === 0 ? (
          <div className="p-4 text-slate-500">Für dieses Gerät gilt keine Überwachungsregel.</div>
        ) : (
          <table className="grid-table">
            <thead>
              <tr>
                <th className="w-32">Status</th>
                <th>Prüfung</th>
                <th>Ergebnis</th>
                <th>Schwellwerte</th>
                <th className="w-36">Zustand seit</th>
              </tr>
            </thead>
            <tbody>
              {checks.map((c) => (
                <tr key={c.ruleId}>
                  <td>
                    <StateBadge state={c.state} />
                  </td>
                  <td className="font-semibold">{c.name}</td>
                  <td>{c.detail ?? '–'}</td>
                  <td className="text-xs text-slate-500">{thresholds(c)}</td>
                  <td className="tabular-nums" title={formatDateTime(c.since)}>
                    {formatRelative(c.since)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Verlauf CPU/RAM */}
      <div className="panel">
        <div className="panel-header">
          <span>CPU- und RAM-Auslastung</span>
          <div className="flex items-center gap-2">
            <div className="inline-flex overflow-hidden rounded border border-slate-300">
              {RANGES.map((r) => (
                <button
                  key={r.hours}
                  onClick={() => setHours(r.hours)}
                  className={clsx('border-r border-slate-300 px-2.5 py-1 text-xs font-normal last:border-r-0', hours === r.hours ? 'bg-brand-700 font-semibold text-white' : 'bg-white text-slate-600 hover:bg-slate-50')}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <button className="btn btn-sm" onClick={() => setAsTable((v) => !v)}>
              {asTable ? 'Diagramm' : 'Tabelle'}
            </button>
          </div>
        </div>
        <div className="p-4">
          {metrics.isLoading ? (
            <Spinner />
          ) : !metrics.data?.points.length ? (
            <div className="py-8 text-center text-slate-500">Noch keine Messwerte in diesem Zeitraum.</div>
          ) : asTable ? (
            <MetricsTable points={metrics.data.points} />
          ) : (
            <MetricsChart points={metrics.data.points} hours={hours} gapMs={hours > 6 ? 15 * 60_000 : 5 * 60_000} />
          )}
        </div>
      </div>

      {/* Laufwerke */}
      <div className="panel">
        <div className="panel-header">
          <span>Laufwerke</span>
          {disks && <span className="text-xs font-normal text-slate-500">gemessen {formatRelative(disks.ts)}</span>}
        </div>
        {!disks || disks.list.length === 0 ? (
          <div className="p-4 text-slate-500">Noch keine Laufwerksdaten. „Jetzt prüfen“ startet eine Messung.</div>
        ) : (
          <table className="grid-table">
            <thead>
              <tr>
                <th className="w-48">Laufwerk</th>
                <th>Bezeichnung</th>
                <th className="w-28">Größe</th>
                <th className="w-80">Belegung</th>
              </tr>
            </thead>
            <tbody>
              {disks.list.map((d) => {
                const used = d.size ? ((d.size - d.free) / d.size) * 100 : 0;
                const diskRule = checks.find((c) => c.checkType === 'disk');
                const state = diskRule?.failThreshold != null && used >= diskRule.failThreshold ? 'failed' : diskRule?.warnThreshold != null && used >= diskRule.warnThreshold ? 'warning' : 'ok';
                return (
                  <tr key={d.name}>
                    <td className="font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        <StateIcon state={state} className="size-3.5" />
                        {d.name}
                      </span>
                    </td>
                    <td className="text-slate-500">{d.label ?? '–'}</td>
                    <td className="tabular-nums">{formatBytes(d.size)}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
                          <div className={clsx('h-full rounded-full', state === 'failed' ? 'bg-fail' : state === 'warning' ? 'bg-warn' : 'bg-brand-500')} style={{ width: `${Math.round(used)}%` }} />
                        </div>
                        <span className="w-36 text-right text-xs text-slate-600 tabular-nums">
                          {Math.round(used)} % · {formatBytes(d.free)} frei
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Alarmverlauf */}
      <div className="panel">
        <div className="panel-header">Alarmverlauf (30 Tage)</div>
        {!history.data?.alerts.length ? (
          <div className="p-4 text-slate-500">Keine Alarme in den letzten 30 Tagen.</div>
        ) : (
          <table className="grid-table">
            <thead>
              <tr>
                <th className="w-28">Schwere</th>
                <th>Meldung</th>
                <th className="w-40">Beginn</th>
                <th className="w-40">Ende</th>
              </tr>
            </thead>
            <tbody>
              {history.data.alerts.map((a) => (
                <tr key={a.id}>
                  <td>
                    <StateBadge state={a.severity} />
                  </td>
                  <td>{a.message}</td>
                  <td className="tabular-nums">{formatDateTime(new Date(a.startedAt).getTime())}</td>
                  <td className="tabular-nums">
                    {a.resolvedAt ? formatDateTime(new Date(a.resolvedAt).getTime()) : <span className="font-semibold text-fail">offen</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
