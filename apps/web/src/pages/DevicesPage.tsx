import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Monitor, RefreshCw, Search, TriangleAlert } from 'lucide-react';
import { api, type DeviceClass } from '../api';
import { scopeQuery, useScope } from '../lib/scope';
import { DeviceTable } from '../components/DeviceTable';
import { EmptyState, ErrorBox, PageHeader, Spinner } from '../components/ui';
import { InstallAgentButton } from './CustomersPage';

type StatusFilter = 'all' | 'problems' | 'online' | 'offline';

/** Geräteliste für den aktuellen Arbeitsbereich. */
export function DevicesPage() {
  const { scope } = useScope();
  const q = scopeQuery(scope);
  const devices = useQuery({ queryKey: ['devices', q], queryFn: () => api.devices(q) });

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [cls, setCls] = useState<DeviceClass | 'all'>('all');

  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (devices.data?.devices ?? []).filter((d) => {
      if (status === 'online' && !d.online) return false;
      if (status === 'offline' && d.online) return false;
      if (status === 'problems' && d.health === 'ok' && d.online) return false;
      if (cls !== 'all' && d.deviceClass !== cls) return false;
      if (!s) return true;
      return [d.name, d.hostname, d.ip, d.os, d.customer?.name, d.site?.name].some((v) => v?.toLowerCase().includes(s));
    });
  }, [devices.data, search, status, cls]);

  const all = devices.data?.devices ?? [];
  const onlineCount = all.filter((d) => d.online).length;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Alle Geräte"
        subtitle={`${all.length} Geräte · ${onlineCount} online · ${all.length - onlineCount} offline · ${all.filter((d) => d.health !== 'ok').length} mit Alarmen`}
        actions={
          <>
            <button className="btn" onClick={() => devices.refetch()} disabled={devices.isFetching}>
              <RefreshCw className={clsx('size-3.5', devices.isFetching && 'animate-spin')} /> Aktualisieren
            </button>
            <InstallAgentButton />
          </>
        }
      />

      {/* Filterleiste */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2">
        <div className="relative w-72">
          <Search className="pointer-events-none absolute top-2 left-2 size-3.5 text-slate-400" />
          <input className="input pl-7" placeholder="Name, IP, Betriebssystem …" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            ['all', 'Alle'],
            ['problems', 'Mit Problemen'],
            ['online', 'Online'],
            ['offline', 'Offline'],
          ]}
        />
        <select className="input w-auto" value={cls} onChange={(e) => setCls(e.target.value as DeviceClass | 'all')}>
          <option value="all">Alle Geräteklassen</option>
          <option value="workstation">Workstations</option>
          <option value="laptop">Laptops</option>
          <option value="server">Server</option>
          <option value="other">Sonstige</option>
        </select>
        <span className="ml-auto text-xs text-slate-500">{list.length} angezeigt</span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-white">
        {devices.isLoading ? (
          <div className="flex justify-center p-10">
            <Spinner className="size-6" />
          </div>
        ) : devices.error ? (
          <div className="p-6">
            <ErrorBox error={devices.error} />
          </div>
        ) : list.length === 0 ? (
          all.length === 0 ? (
            <EmptyState icon={<Monitor className="size-10 text-slate-300" />} title="Noch keine Geräte">
              Lege unter „Kunden & Standorte“ einen Standort an und installiere dort den Agenten.
            </EmptyState>
          ) : (
            <EmptyState icon={<TriangleAlert className="size-10 text-slate-300" />} title="Keine Treffer">
              Kein Gerät passt zu den Filtern.
            </EmptyState>
          )
        ) : (
          <DeviceTable devices={list} hideCustomer={scope.level === 'customer' || scope.level === 'site'} />
        )}
      </div>
    </div>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
}) {
  return (
    <div className="inline-flex overflow-hidden rounded border border-slate-300 bg-white">
      {options.map(([v, label]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          className={clsx(
            'border-r border-slate-300 px-3 py-1.5 text-[13px] last:border-r-0',
            value === v ? 'bg-brand-700 font-semibold text-white' : 'text-slate-600 hover:bg-slate-50',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
