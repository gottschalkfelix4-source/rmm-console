import clsx from 'clsx';
import {
  Ban,
  CircleArrowDown,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleX,
  Clock,
  LoaderCircle,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
  TriangleAlert,
} from 'lucide-react';
import type { Approval, DevicePatchStatus, PatchCategory, PatchJobStatus, PatchPolicy } from '../api';

// Zustände werden immer als Symbol + Text gezeigt; Farbe ist nur zusätzlich.

export const DEVICE_STATUS: Record<DevicePatchStatus, { label: string; Icon: typeof CircleCheck; cls: string; bg: string }> = {
  error: { label: 'Scan-Fehler', Icon: CircleX, cls: 'text-fail', bg: 'bg-fail/10' },
  'install-pending': { label: 'Installation ausstehend', Icon: CircleArrowDown, cls: 'text-warn', bg: 'bg-warn/10' },
  reboot: { label: 'Neustart ausstehend', Icon: RotateCcw, cls: 'text-warn', bg: 'bg-warn/10' },
  'approval-pending': { label: 'Freigabe ausstehend', Icon: CircleHelp, cls: 'text-brand-600', bg: 'bg-brand-50' },
  'not-scanned': { label: 'Noch nicht gescannt', Icon: CircleDashed, cls: 'text-off', bg: 'bg-slate-100' },
  ok: { label: 'Aktuell', Icon: CircleCheck, cls: 'text-ok', bg: 'bg-ok/10' },
  unsupported: { label: 'Nicht unterstützt', Icon: Ban, cls: 'text-off', bg: 'bg-slate-100' },
};

export const DEVICE_STATUS_ORDER: DevicePatchStatus[] = ['error', 'install-pending', 'reboot', 'approval-pending', 'not-scanned', 'ok', 'unsupported'];

export function PatchStatusBadge({ status }: { status: DevicePatchStatus }) {
  const m = DEVICE_STATUS[status];
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap', m.bg, m.cls)}>
      <m.Icon className="size-3.5" />
      <span className={m.cls === 'text-warn' ? 'text-amber-800' : undefined}>{m.label}</span>
    </span>
  );
}

export const CATEGORY_LABEL: Record<PatchCategory, string> = {
  security: 'Sicherheitsupdate',
  critical: 'Kritisches Update',
  definition: 'Definitionsupdate',
  rollup: 'Updaterollup',
  feature: 'Feature Pack',
  driver: 'Treiber',
  update: 'Update',
  upgrade: 'Funktionsupgrade',
  other: 'Sonstiges',
};

export const CATEGORY_ORDER: PatchCategory[] = ['security', 'critical', 'definition', 'rollup', 'update', 'feature', 'driver', 'upgrade', 'other'];

export function CategoryLabel({ category }: { category: PatchCategory }) {
  const important = category === 'security' || category === 'critical';
  return (
    <span className={clsx('inline-flex items-center gap-1 whitespace-nowrap', important && 'font-semibold text-slate-800')}>
      {important && <TriangleAlert className="size-3.5 text-warn" aria-hidden />}
      {CATEGORY_LABEL[category]}
    </span>
  );
}

const SEVERITY_DE: Record<string, string> = { Critical: 'Kritisch', Important: 'Hoch', Moderate: 'Mittel', Low: 'Niedrig' };
export const severityLabel = (s: string | null) => (s ? (SEVERITY_DE[s] ?? s) : '–');

export function ApprovalBadge({ approval }: { approval: Approval }) {
  if (approval.state === 'approved')
    return (
      <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap text-ok" title={approval.source === 'policy' ? 'Automatisch über die Patch-Richtlinie genehmigt' : 'Manuell genehmigt'}>
        <ThumbsUp className="size-3.5" />
        <span className="text-slate-700">{approval.source === 'policy' ? 'Genehmigt (Richtlinie)' : 'Genehmigt'}</span>
      </span>
    );
  if (approval.state === 'declined')
    return (
      <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap text-slate-500" title="Manuell abgelehnt – wird nicht installiert">
        <ThumbsDown className="size-3.5" /> Abgelehnt
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap text-brand-600" title="Wartet auf Freigabe">
      <CircleHelp className="size-3.5" />
      <span className="text-slate-700">Offen</span>
    </span>
  );
}

export const JOB_STATUS: Record<PatchJobStatus, { label: string; Icon: typeof CircleCheck; cls: string }> = {
  queued: { label: 'Wartet', Icon: Clock, cls: 'text-off' },
  running: { label: 'Läuft', Icon: LoaderCircle, cls: 'text-brand-600 animate-spin' },
  succeeded: { label: 'Erfolgreich', Icon: CircleCheck, cls: 'text-ok' },
  partial: { label: 'Teilweise', Icon: TriangleAlert, cls: 'text-warn' },
  failed: { label: 'Fehlgeschlagen', Icon: CircleX, cls: 'text-fail' },
};

export function JobStatus({ status }: { status: PatchJobStatus }) {
  const m = JOB_STATUS[status];
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <m.Icon className={clsx('size-3.5', m.cls)} aria-hidden />
      {m.label}
    </span>
  );
}

/** Wochentage in Anzeige-Reihenfolge (Montag zuerst), Werte wie Date.getDay() */
export const WEEKDAYS: [number, string][] = [
  [1, 'Mo'],
  [2, 'Di'],
  [3, 'Mi'],
  [4, 'Do'],
  [5, 'Fr'],
  [6, 'Sa'],
  [0, 'So'],
];

export function windowLabel(p: Pick<PatchPolicy, 'installDays' | 'installTime' | 'windowHours'>) {
  if (!p.installDays.length) return 'Keine automatische Installation';
  const days = WEEKDAYS.filter(([d]) => p.installDays.includes(d)).map(([, l]) => l);
  return `${days.length === 7 ? 'Täglich' : days.join(', ')} ${p.installTime} Uhr · ${p.windowHours} h`;
}

export const MANAGER_LABEL: Record<string, string> = { windows: 'Windows Update', apt: 'apt', dnf: 'dnf', unsupported: '–' };
