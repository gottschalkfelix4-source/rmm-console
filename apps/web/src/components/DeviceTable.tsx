import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, ArrowUpDown, Monitor, Terminal } from 'lucide-react';
import type { Device } from '../api';
import { formatRelative } from '../lib/format';
import { DeviceClassIcon, deviceState, StateIcon, stateLabel } from './ui';

type SortKey = 'status' | 'name' | 'class' | 'customer' | 'site' | 'os' | 'ip' | 'lastSeen';

const COLUMNS: { key: SortKey; label: string; className?: string }[] = [
  { key: 'status', label: 'Status', className: 'w-16' },
  { key: 'class', label: 'Klasse', className: 'w-14' },
  { key: 'name', label: 'Gerätename' },
  { key: 'customer', label: 'Kunde' },
  { key: 'site', label: 'Standort' },
  { key: 'os', label: 'Betriebssystem' },
  { key: 'ip', label: 'IP-Adresse' },
  { key: 'lastSeen', label: 'Zuletzt gesehen' },
];

function sortValue(d: Device, key: SortKey): string | number {
  switch (key) {
    case 'status':
      return { failed: 0, offline: 1, warning: 2, nodata: 3, ok: 4 }[deviceState(d)];
    case 'name':
      return d.name.toLowerCase();
    case 'class':
      return d.deviceClass;
    case 'customer':
      return d.customer?.name.toLowerCase() ?? '~';
    case 'site':
      return d.site?.name.toLowerCase() ?? '~';
    case 'os':
      return d.os?.toLowerCase() ?? '~';
    case 'ip':
      return d.ip ?? '~';
    case 'lastSeen':
      return d.lastSeen ?? 0;
  }
}

export function DeviceTable({ devices, hideCustomer }: { devices: Device[]; hideCustomer?: boolean }) {
  const navigate = useNavigate();
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 });

  const sorted = useMemo(() => {
    return [...devices].sort((a, b) => {
      const va = sortValue(a, sort.key);
      const vb = sortValue(b, sort.key);
      return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
    });
  }, [devices, sort]);

  const columns = COLUMNS.filter((c) => !(hideCustomer && c.key === 'customer'));

  return (
    <table className="grid-table">
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.key} className={c.className}>
              <button
                className="inline-flex items-center gap-1 uppercase hover:text-slate-800"
                onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? (s.dir === 1 ? -1 : 1) : 1 }))}
              >
                {c.label}
                {sort.key === c.key ? (
                  sort.dir === 1 ? (
                    <ArrowUp className="size-3" />
                  ) : (
                    <ArrowDown className="size-3" />
                  )
                ) : (
                  <ArrowUpDown className="size-3 opacity-30" />
                )}
              </button>
            </th>
          ))}
          <th className="w-24 text-right">Aktionen</th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((d) => (
          <tr key={d.id} className="cursor-pointer" onClick={() => navigate(`/devices/${encodeURIComponent(d.id)}`)}>
            <td>
              <span className="inline-flex items-center gap-1.5">
                <StateIcon
                  state={deviceState(d)}
                  title={`${stateLabel(deviceState(d))}${d.alertCount ? ` · ${d.alertCount} offene Alarme` : ''}${!d.online ? ' · Agent offline' : ''}`}
                />
                {d.alertCount > 0 && <span className="text-[11px] font-semibold text-slate-500 tabular-nums">{d.alertCount}</span>}
              </span>
            </td>
            <td>
              <DeviceClassIcon cls={d.deviceClass} />
            </td>
            <td className="font-semibold text-brand-700">
              <Link to={`/devices/${encodeURIComponent(d.id)}`} onClick={(e) => e.stopPropagation()} className="hover:underline">
                {d.name}
              </Link>
            </td>
            {!hideCustomer && <td>{d.customer?.name ?? <span className="text-slate-400 italic">nicht zugeordnet</span>}</td>}
            <td>{d.site?.name ?? <span className="text-slate-400">{d.groupName ?? '–'}</span>}</td>
            <td className="max-w-64 truncate" title={d.os ?? ''}>
              {d.os ?? '–'}
            </td>
            <td className="tabular-nums">{d.ip ?? '–'}</td>
            <td className={clsx('tabular-nums', !d.online && 'text-fail')}>{d.online ? 'jetzt' : formatRelative(d.lastSeen)}</td>
            <td className="text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
              <QuickAction to={`/devices/${encodeURIComponent(d.id)}/desktop`} disabled={!d.online} title="Remote Desktop">
                <Monitor className="size-3.5" />
              </QuickAction>
              <QuickAction to={`/devices/${encodeURIComponent(d.id)}/terminal`} disabled={!d.online} title="Terminal">
                <Terminal className="size-3.5" />
              </QuickAction>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function QuickAction({ to, disabled, title, children }: { to: string; disabled: boolean; title: string; children: React.ReactNode }) {
  if (disabled) {
    return (
      <span className="ml-1 inline-flex rounded border border-slate-200 p-1 text-slate-300" title={`${title} (Gerät offline)`}>
        {children}
      </span>
    );
  }
  return (
    <Link to={to} title={title} className="ml-1 inline-flex rounded border border-slate-200 p-1 text-slate-600 hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700">
      {children}
    </Link>
  );
}
