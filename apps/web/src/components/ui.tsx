import { useEffect, type ReactNode } from 'react';
import clsx from 'clsx';
import { CircleCheck, CircleDashed, CircleX, HelpCircle, Laptop, LoaderCircle, Monitor, Server, TriangleAlert, Unplug, X } from 'lucide-react';
import type { DeviceClass } from '../api';

export function StatusDot({ online, className }: { online: boolean; className?: string }) {
  return (
    <span
      title={online ? 'Online' : 'Offline'}
      className={clsx('inline-block size-2.5 shrink-0 rounded-full ring-2', online ? 'bg-ok ring-ok/20' : 'bg-fail ring-fail/20', className)}
    />
  );
}

export function StatusBadge({ online }: { online: boolean }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold',
        online ? 'bg-ok/10 text-ok' : 'bg-fail/10 text-fail',
      )}
    >
      <StatusDot online={online} className="ring-0" />
      {online ? 'Online' : 'Offline'}
    </span>
  );
}

const CLASS_LABEL: Record<DeviceClass, string> = {
  workstation: 'Workstation',
  laptop: 'Laptop',
  server: 'Server',
  other: 'Sonstiges',
};

export function DeviceClassIcon({ cls, className = 'size-4' }: { cls: DeviceClass; className?: string }) {
  const Icon = cls === 'server' ? Server : cls === 'laptop' ? Laptop : cls === 'workstation' ? Monitor : HelpCircle;
  return (
    <span title={CLASS_LABEL[cls]}>
      <Icon className={clsx('text-slate-500', className)} />
    </span>
  );
}

export const deviceClassLabel = (cls: DeviceClass) => CLASS_LABEL[cls];

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle className={clsx('size-4 animate-spin text-brand-600', className)} />;
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 bg-white px-6 py-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-800">{title}</h1>
        {subtitle && <div className="mt-0.5 text-xs text-slate-500">{subtitle}</div>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 'max-w-lg',
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 pt-[10vh]" onMouseDown={onClose}>
      <div className={clsx('panel w-full shadow-xl', width)} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="panel-header bg-brand-900 text-white">
          <span>{title}</span>
          <button onClick={onClose} className="rounded p-0.5 hover:bg-white/10" aria-label="Schließen">
            <X className="size-4" />
          </button>
        </div>
        <div className="p-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div className="rounded border border-fail/30 bg-fail/5 px-3 py-2 text-[13px] text-fail">
      {error instanceof Error ? error.message : String(error)}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center text-slate-500">
      {icon}
      <div className="text-sm font-semibold text-slate-700">{title}</div>
      {children && <div className="max-w-md text-[13px]">{children}</div>}
    </div>
  );
}

// ---- Monitoring-Status ---------------------------------------------------------
// Zustand wird immer über Symbolform + Text vermittelt, Farbe ist nur zusätzlich.

const STATE_META = {
  ok: { label: 'OK', Icon: CircleCheck, cls: 'text-ok', bg: 'bg-ok/10' },
  warning: { label: 'Warnung', Icon: TriangleAlert, cls: 'text-warn', bg: 'bg-warn/10' },
  failed: { label: 'Fehler', Icon: CircleX, cls: 'text-fail', bg: 'bg-fail/10' },
  nodata: { label: 'Keine Daten', Icon: CircleDashed, cls: 'text-off', bg: 'bg-slate-100' },
  offline: { label: 'Offline', Icon: Unplug, cls: 'text-off', bg: 'bg-slate-100' },
} as const;
export type StateKey = keyof typeof STATE_META;

export const stateLabel = (s: StateKey) => STATE_META[s].label;

export function StateIcon({ state, className = 'size-4', title }: { state: StateKey; className?: string; title?: string }) {
  const m = STATE_META[state];
  return (
    <span title={title ?? m.label} className="inline-flex">
      <m.Icon className={clsx(m.cls, className)} aria-label={m.label} />
    </span>
  );
}

export function StateBadge({ state, label }: { state: StateKey; label?: string }) {
  const m = STATE_META[state];
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap', m.bg, m.cls)}>
      <m.Icon className="size-3.5" />
      <span className={state === 'warning' ? 'text-amber-800' : undefined}>{label ?? m.label}</span>
    </span>
  );
}

/** Gesamtstatus eines Geräts für Listen: Fehler-Alarm vor offline, danach Warnung bzw. OK */
export function deviceState(d: { online: boolean; health: 'ok' | 'warning' | 'failed' }): StateKey {
  if (d.health === 'failed') return 'failed';
  if (!d.online) return 'offline';
  return d.health;
}
