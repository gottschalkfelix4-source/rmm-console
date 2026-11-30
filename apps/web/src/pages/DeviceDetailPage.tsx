import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Activity,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  Info,
  Monitor,
  Moon,
  Power,
  RotateCw,
  Package,
  ScrollText,
  Terminal,
} from 'lucide-react';
import { api, type DeviceDetail, type RemoteMode } from '../api';
import { formatBytes, formatDateTime, formatRelative } from '../lib/format';
import { DeviceClassIcon, deviceClassLabel, ErrorBox, Modal, Spinner, StateBadge, StatusBadge } from '../components/ui';
import { DeviceMonitoringTab } from './DeviceMonitoringTab';
import { MeshUrlProblem, meshUrlProblem } from '../components/MeshUrlProblem';
import { DevicePatchesTab } from './DevicePatchesTab';

const TABS: { key: string; label: string; icon: React.ComponentType<{ className?: string }>; remote?: RemoteMode }[] = [
  { key: 'overview', label: 'Übersicht', icon: Info },
  { key: 'monitoring', label: 'Monitoring', icon: Activity },
  { key: 'patches', label: 'Patches', icon: Package },
  { key: 'desktop', label: 'Remote Desktop', icon: Monitor, remote: 'desktop' },
  { key: 'terminal', label: 'Terminal', icon: Terminal, remote: 'terminal' },
  { key: 'files', label: 'Dateien', icon: FolderOpen, remote: 'files' },
  { key: 'events', label: 'Ereignisse', icon: ScrollText, remote: 'events' },
];

export function DeviceDetailPage() {
  const { id = '', tab = 'overview' } = useParams();
  const detail = useQuery({ queryKey: ['device', id], queryFn: () => api.device(id) });

  if (detail.isLoading) {
    return (
      <div className="flex justify-center p-10">
        <Spinner className="size-6" />
      </div>
    );
  }
  if (detail.error || !detail.data) {
    return (
      <div className="p-6">
        <ErrorBox error={detail.error ?? 'Gerät nicht gefunden'} />
      </div>
    );
  }

  const { device } = detail.data;
  const activeTab = TABS.find((t) => t.key === tab) ?? TABS[0]!;
  const base = `/devices/${encodeURIComponent(id)}`;

  return (
    <div className="flex h-full flex-col">
      {/* Kopf mit Gerätedaten und Aktionen */}
      <div className="border-b border-slate-200 bg-white px-6 pt-3">
        <div className="mb-1 flex items-center gap-1 text-xs text-slate-500">
          <Link to="/devices" className="hover:underline">
            Alle Geräte
          </Link>
          <ChevronRight className="size-3" />
          <span>{device.customer?.name ?? 'Nicht zugeordnet'}</span>
          {device.site && (
            <>
              <ChevronRight className="size-3" />
              <span>{device.site.name}</span>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <DeviceClassIcon cls={device.deviceClass} className="size-7" />
          <div>
            <h1 className="text-lg leading-tight font-semibold">{device.name}</h1>
            <div className="text-xs text-slate-500">
              {device.os ?? 'Unbekanntes Betriebssystem'} · {device.ip ?? 'keine IP'}
            </div>
          </div>
          <StatusBadge online={device.online} />
          {device.alertCount > 0 && (
            <Link to={`${base}/monitoring`}>
              <StateBadge state={device.health} label={`${device.alertCount} ${device.alertCount === 1 ? 'Alarm' : 'Alarme'}`} />
            </Link>
          )}
          <div className="ml-auto">
            <PowerMenu deviceId={id} disabled={!device.online} />
          </div>
        </div>
        <nav className="mt-3 -mb-px flex gap-1">
          {TABS.map((t) => (
            <NavLink
              key={t.key}
              to={t.key === 'overview' ? base : `${base}/${t.key}`}
              end
              className={clsx(
                'flex items-center gap-1.5 border-b-2 px-3 py-2 text-[13px]',
                activeTab.key === t.key
                  ? 'border-brand-600 font-semibold text-brand-800'
                  : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-800',
              )}
            >
              <t.icon className="size-3.5" />
              {t.label}
            </NavLink>
          ))}
        </nav>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {activeTab.remote ? (
          <RemoteFrame key={activeTab.key} deviceId={id} mode={activeTab.remote} online={device.online} />
        ) : activeTab.key === 'monitoring' ? (
          <DeviceMonitoringTab deviceId={id} online={device.online} />
        ) : activeTab.key === 'patches' ? (
          <DevicePatchesTab deviceId={id} online={device.online} />
        ) : (
          <Overview data={detail.data} />
        )}
      </div>
    </div>
  );
}

/** Bettet die passende MeshCentral-Ansicht ein. Die URL enthält ein kurzlebiges Login-Token. */
function RemoteFrame({ deviceId, mode, online }: { deviceId: string; mode: RemoteMode; online: boolean }) {
  const remote = useQuery({
    queryKey: ['remote', deviceId, mode],
    queryFn: () => api.remoteUrl(deviceId, mode),
    staleTime: 50 * 60 * 1000, // Token gilt 60 Minuten
    gcTime: 0,
  });
  const iframeRef = useRef<HTMLIFrameElement>(null);

  if (!online && mode !== 'events') {
    return (
      <div className="m-6 rounded border border-warn/40 bg-warn/5 p-4 text-[13px] text-slate-700">
        Das Gerät ist offline. Remote-Zugriff ist erst wieder möglich, wenn sich der Agent meldet.
      </div>
    );
  }
  if (remote.isLoading) {
    return (
      <div className="flex justify-center p-10">
        <Spinner className="size-6" />
      </div>
    );
  }
  if (remote.error || !remote.data) return <div className="p-6"><ErrorBox error={remote.error} /></div>;

  const origin = new URL(remote.data.url).origin;
  const problem = meshUrlProblem(remote.data.url);
  if (problem) return <div className="p-6"><MeshUrlProblem problem={problem} url={origin} /></div>;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-1.5 text-xs text-slate-500">
        <span>
          Bleibt der Bereich leer, öffne einmal{' '}
          <a href={origin} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">
            {origin}
          </a>{' '}
          und akzeptiere das Zertifikat der Remote-Engine.
        </span>
        <a href={remote.data.url} target="_blank" rel="noreferrer" className="btn btn-sm ml-auto">
          <ExternalLink className="size-3" /> In neuem Fenster
        </a>
      </div>
      <iframe
        ref={iframeRef}
        src={remote.data.url}
        title={`Remote ${mode}`}
        className="min-h-[600px] w-full flex-1 border-0 bg-white"
        allow="clipboard-read; clipboard-write; fullscreen"
      />
    </div>
  );
}

function PowerMenu({ deviceId, disabled }: { deviceId: string; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<null | { action: 'restart' | 'shutdown' | 'sleep'; label: string }>(null);
  const ref = useRef<HTMLDivElement>(null);
  const power = useMutation({
    mutationFn: (action: 'restart' | 'shutdown' | 'sleep') => api.power(deviceId, action),
    onSuccess: () => setConfirmAction(null),
  });

  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const items = [
    { action: 'restart' as const, label: 'Neu starten', icon: RotateCw },
    { action: 'shutdown' as const, label: 'Herunterfahren', icon: Power },
    { action: 'sleep' as const, label: 'Ruhezustand', icon: Moon },
  ];

  return (
    <div className="relative" ref={ref}>
      <button className="btn" disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <Power className="size-3.5" /> Energie
      </button>
      {open && (
        <div className="panel absolute right-0 z-20 mt-1 w-44 py-1 shadow-lg">
          {items.map((i) => (
            <button
              key={i.action}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-brand-50"
              onClick={() => {
                setOpen(false);
                setConfirmAction(i);
              }}
            >
              <i.icon className="size-3.5 text-slate-500" /> {i.label}
            </button>
          ))}
        </div>
      )}
      {confirmAction && (
        <Modal
          title={confirmAction.label}
          onClose={() => setConfirmAction(null)}
          footer={
            <>
              <button className="btn" onClick={() => setConfirmAction(null)}>
                Abbrechen
              </button>
              <button className="btn btn-danger" disabled={power.isPending} onClick={() => power.mutate(confirmAction.action)}>
                {confirmAction.label}
              </button>
            </>
          }
        >
          <ErrorBox error={power.error} />
          <p>
            Soll das Gerät wirklich <b>{confirmAction.label.toLowerCase()}</b>? Angemeldete Benutzer werden nicht gewarnt.
          </p>
        </Modal>
      )}
    </div>
  );
}

// ---- Übersicht --------------------------------------------------------------

function Overview({ data }: { data: DeviceDetail }) {
  const { device, details, sysinfo } = data;
  const hw = extractHardware(sysinfo);

  return (
    <div className="grid gap-5 p-6 xl:grid-cols-2">
      <Section title="Allgemein">
        <Prop label="Gerätename" value={device.name} />
        <Prop label="Rechnername" value={device.hostname} />
        <Prop label="Geräteklasse" value={deviceClassLabel(device.deviceClass)} />
        <Prop label="Kunde" value={device.customer?.name ?? 'nicht zugeordnet'} />
        <Prop label="Standort" value={device.site?.name ?? device.groupName} />
        <Prop label="Status" value={<StatusBadge online={device.online} />} />
        <Prop label="Zuletzt gesehen" value={device.online ? 'jetzt' : `${formatRelative(device.lastSeen)} (${formatDateTime(device.lastSeen)})`} />
        <Prop label="Letzter Start" value={details.lastBootTime ? formatDateTime(details.lastBootTime) : null} />
        <Prop label="Angemeldete Benutzer" value={details.users.length ? details.users.join(', ') : null} />
        <Prop label="Beschreibung" value={device.description} />
      </Section>

      <Section title="Betriebssystem & Netzwerk">
        <Prop label="Betriebssystem" value={device.os} />
        <Prop label="Version / Build" value={hw.osVersion} />
        <Prop label="IP-Adresse" value={device.ip} />
        <Prop label="Agent-Version" value={device.agentVersion} />
      </Section>

      <Section title="Hardware">
        <Prop label="Hersteller" value={hw.vendor} />
        <Prop label="Modell" value={hw.model} />
        <Prop label="Seriennummer" value={hw.serial} />
        <Prop label="Prozessor" value={hw.cpu} />
        <Prop label="Arbeitsspeicher" value={hw.memory ? formatBytes(hw.memory) : null} />
        <Prop label="BIOS" value={hw.bios} />
        {!sysinfo && <div className="px-4 py-2 text-xs text-slate-500">Der Agent hat noch keine Hardwaredaten gemeldet.</div>}
      </Section>

      <Section title="Sicherheit">
        <Prop label="Virenschutz" value={details.securityCenter?.antiVirus} />
        <Prop label="Firewall" value={details.securityCenter?.firewall} />
        <Prop label="Automatische Updates" value={details.securityCenter?.autoUpdate} />
        {details.antivirus.map((av) => (
          <Prop
            key={av.product}
            label={av.product}
            value={`${av.enabled ? 'aktiv' : 'inaktiv'} · ${av.updated ? 'aktuell' : 'nicht aktuell'}`}
          />
        ))}
      </Section>

      {hw.volumes.length > 0 && (
        <div className="panel xl:col-span-2">
          <div className="panel-header">Laufwerke</div>
          <table className="grid-table">
            <thead>
              <tr>
                <th className="w-24">Laufwerk</th>
                <th>Bezeichnung</th>
                <th className="w-28">Dateisystem</th>
                <th className="w-28">Größe</th>
                <th className="w-72">Belegung</th>
              </tr>
            </thead>
            <tbody>
              {hw.volumes.map((v) => {
                const used = v.size && v.free != null ? (v.size - v.free) / v.size : null;
                return (
                  <tr key={v.name}>
                    <td className="font-semibold">{v.name}</td>
                    <td>{v.label ?? '–'}</td>
                    <td>{v.fs ?? '–'}</td>
                    <td className="tabular-nums">{formatBytes(v.size)}</td>
                    <td>
                      {used != null && (
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
                            <div
                              className={clsx('h-full', used > 0.9 ? 'bg-fail' : used > 0.8 ? 'bg-warn' : 'bg-brand-500')}
                              style={{ width: `${Math.round(used * 100)}%` }}
                            />
                          </div>
                          <span className="w-28 text-right text-xs text-slate-500 tabular-nums">{formatBytes(v.free)} frei</span>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="panel">
      <div className="panel-header">{title}</div>
      <dl className="divide-y divide-slate-100">{children}</dl>
    </div>
  );
}

function Prop({ label, value }: { label: string; value: React.ReactNode }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <div className="grid grid-cols-[180px_1fr] gap-3 px-4 py-1.5">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-slate-800">{value}</dd>
    </div>
  );
}

interface Volume {
  name: string;
  label?: string;
  fs?: string;
  size?: number;
  free?: number;
}

/** Zieht die wichtigsten Werte aus den (je nach Betriebssystem unterschiedlich aufgebauten) Agent-Hardwaredaten. */
function extractHardware(sysinfo: any) {
  const id = sysinfo?.identifiers ?? {};
  const win = sysinfo?.windows ?? {};
  const linux = sysinfo?.linux ?? {};
  const join = (...v: unknown[]) => v.filter((x) => typeof x === 'string' && x.trim()).join(' ') || null;

  let memory: number | null = null;
  if (Array.isArray(win.memory)) {
    memory = win.memory.reduce((a: number, m: any) => a + (Number(m.Capacity) || 0), 0) || null;
  } else if (Array.isArray(sysinfo?.linux?.memory)) {
    memory = sysinfo.linux.memory.reduce((a: number, m: any) => a + (Number(m.Size ?? m.size) || 0), 0) || null;
  }

  const volumes: Volume[] = [];
  if (win.volumes && typeof win.volumes === 'object') {
    for (const [name, v] of Object.entries<any>(win.volumes)) {
      if (!v) continue;
      volumes.push({ name: `${name}:`, label: v.name || undefined, fs: v.type, size: Number(v.size) || undefined, free: v.sizeremaining != null ? Number(v.sizeremaining) : undefined });
    }
  }

  return {
    vendor: join(id.product_vendor ?? id.board_vendor ?? linux.sys_vendor),
    model: join(id.product_name ?? linux.product_name, id.product_version),
    serial: join(id.product_serial ?? id.board_serial),
    cpu: join(id.cpu_name ?? (Array.isArray(win.cpu) ? win.cpu[0]?.Name : null)),
    bios: join(id.bios_vendor, id.bios_version, id.bios_date ? `(${id.bios_date})` : null),
    osVersion: join(win.osinfo?.Version, win.osinfo?.BuildNumber ? `Build ${win.osinfo.BuildNumber}` : null),
    memory,
    volumes,
  };
}
