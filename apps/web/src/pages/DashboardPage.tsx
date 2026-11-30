import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Building2, CircleCheck, CircleX, Monitor, TriangleAlert, Unplug } from 'lucide-react';
import { api } from '../api';
import { scopeQuery, useScope } from '../lib/scope';
import { formatRelative } from '../lib/format';
import { PageHeader, Spinner, StateIcon } from '../components/ui';

export function DashboardPage() {
  const { scope, setScope } = useScope();
  const q = scopeQuery(scope);
  const devices = useQuery({ queryKey: ['devices', q], queryFn: () => api.devices(q) });
  const tree = useQuery({ queryKey: ['tree'], queryFn: api.tree });
  const aq = { ...q, status: 'open' as const };
  const alerts = useQuery({ queryKey: ['alerts', aq], queryFn: () => api.alerts(aq) });
  const openAlerts = alerts.data?.alerts ?? [];
  const failedCount = openAlerts.filter((a) => a.severity === 'failed').length;
  const warnCount = openAlerts.length - failedCount;

  const list = devices.data?.devices ?? [];
  const online = list.filter((d) => d.online).length;
  const offline = list.length - online;

  const customers =
    scope.level === 'so'
      ? (tree.data?.customers ?? [])
      : scope.level === 'customer' || scope.level === 'site'
        ? (tree.data?.customers.filter((c) => c.id === scope.customerId) ?? [])
        : [];

  const recentAlerts = [...openAlerts].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 8);
  const alertsByCustomer = (id: string) => openAlerts.filter((a) => a.customer?.id === id);

  return (
    <div>
      <PageHeader title="Dashboard" subtitle="Zustand aller Geräte im gewählten Arbeitsbereich" />
      {devices.isLoading ? (
        <div className="flex justify-center p-10">
          <Spinner className="size-6" />
        </div>
      ) : (
        <div className="space-y-5 p-6">
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <Kpi label="Geräte gesamt" value={list.length} icon={<Monitor className="size-5" />} to="/devices" />
            <Kpi label={`Online · ${offline} offline`} value={online} icon={offline ? <Unplug className="size-5" /> : <CircleCheck className="size-5" />} tone={offline ? 'neutral' : 'ok'} to="/devices" />
            <Kpi label="Offene Fehler" value={failedCount} icon={failedCount ? <CircleX className="size-5" /> : <CircleCheck className="size-5" />} tone={failedCount ? 'fail' : 'ok'} to="/issues" />
            <Kpi label="Offene Warnungen" value={warnCount} icon={warnCount ? <TriangleAlert className="size-5" /> : <CircleCheck className="size-5" />} tone={warnCount ? 'warn' : 'ok'} to="/issues" />
          </div>

          <div className="grid gap-5 xl:grid-cols-5">
            <div className="panel xl:col-span-3">
              <div className="panel-header">
                <span>Kundenübersicht</span>
                <Link to="/customers" className="text-xs font-normal text-brand-600 hover:underline">
                  Verwalten
                </Link>
              </div>
              {customers.length === 0 ? (
                <div className="p-6 text-center text-slate-500">
                  Noch keine Kunden angelegt. <Link to="/customers" className="text-brand-600 hover:underline">Jetzt anlegen</Link>
                </div>
              ) : (
                <table className="grid-table">
                  <thead>
                    <tr>
                      <th>Kunde</th>
                      <th className="w-20">Standorte</th>
                      <th className="w-20">Geräte</th>
                      <th className="w-28">Probleme</th>
                      <th className="w-64">Verfügbarkeit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {customers.map((c) => (
                      <tr key={c.id} className="cursor-pointer" onClick={() => setScope({ level: 'customer', customerId: c.id })}>
                        <td className="font-semibold text-brand-700">
                          <span className="flex items-center gap-2">
                            <Building2 className="size-3.5 text-slate-400" />
                            {c.name}
                          </span>
                        </td>
                        <td className="tabular-nums">{c.sites.length}</td>
                        <td className="tabular-nums">{c.total}</td>
                        <td>
                          <CustomerProblems alerts={alertsByCustomer(c.id)} />
                        </td>
                        <td>
                          <AvailabilityBar online={c.online} total={c.total} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="panel xl:col-span-2">
              <div className="panel-header">
                <span>Neueste Alarme</span>
                <Link to="/issues" className="text-xs font-normal text-brand-600 hover:underline">
                  Alle Probleme
                </Link>
              </div>
              {recentAlerts.length === 0 ? (
                <div className="flex items-center justify-center gap-2 p-6 text-slate-500">
                  <CircleCheck className="size-4 text-ok" /> Keine offenen Alarme
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {recentAlerts.map((a) => (
                    <li key={a.id}>
                      <Link to={`/devices/${encodeURIComponent(a.deviceId)}/monitoring`} className="flex items-center gap-3 px-4 py-2 hover:bg-brand-50">
                        <StateIcon state={a.severity} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-semibold text-slate-700">
                            {a.deviceName} <span className="font-normal text-slate-500">· {a.ruleName}</span>
                          </div>
                          <div className="truncate text-xs text-slate-500">{a.message}</div>
                        </div>
                        <span className="text-xs whitespace-nowrap text-slate-500">{formatRelative(new Date(a.startedAt).getTime())}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Kpi({
  label,
  value,
  icon,
  tone = 'neutral',
  to,
}: {
  label: string;
  value: number | string;
  icon: React.ReactNode;
  tone?: 'neutral' | 'ok' | 'warn' | 'fail';
  to: string;
}) {
  return (
    <Link to={to} className="panel flex items-center gap-4 p-4 transition hover:border-brand-500">
      <div
        className={clsx(
          'flex size-10 items-center justify-center rounded',
          tone === 'ok' && 'bg-ok/10 text-ok',
          tone === 'fail' && 'bg-fail/10 text-fail',
          tone === 'warn' && 'bg-warn/10 text-warn',
          tone === 'neutral' && 'bg-brand-50 text-brand-700',
        )}
      >
        {icon}
      </div>
      <div>
        <div className="text-2xl font-semibold text-slate-800 tabular-nums">{value}</div>
        <div className="text-xs text-slate-500">{label}</div>
      </div>
    </Link>
  );
}

function AvailabilityBar({ online, total }: { online: number; total: number }) {
  const pct = total ? Math.round((online / total) * 100) : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
        {total > 0 && <div className="h-full bg-ok" style={{ width: `${pct}%` }} />}
      </div>
      <span className="w-20 text-right text-xs text-slate-500 tabular-nums">
        {online}/{total} online
      </span>
    </div>
  );
}

function CustomerProblems({ alerts }: { alerts: { severity: 'warning' | 'failed' }[] }) {
  if (!alerts.length) return <span className="inline-flex items-center gap-1 text-xs text-slate-500"><StateIcon state="ok" className="size-3.5" /> keine</span>;
  const failed = alerts.filter((a) => a.severity === 'failed').length;
  return (
    <span className="inline-flex items-center gap-2 text-xs tabular-nums">
      {failed > 0 && <span className="inline-flex items-center gap-0.5"><StateIcon state="failed" className="size-3.5" />{failed}</span>}
      {alerts.length - failed > 0 && <span className="inline-flex items-center gap-0.5"><StateIcon state="warning" className="size-3.5" />{alerts.length - failed}</span>}
    </span>
  );
}
