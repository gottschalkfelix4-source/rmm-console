import { useEffect, useMemo, useRef, useState } from 'react';
import type { MetricPoint } from '../api';

/**
 * Linien-Diagramm für CPU- und RAM-Auslastung (beide in %, eine gemeinsame Achse 0–100).
 * Farben: kategoriale Slots 1 (blau) und 2 (orange), geprüft auf Farbsehschwächen.
 * Lücken in den Messwerten unterbrechen die Linie, statt sie zu überbrücken.
 */
const SERIES = [
  { key: 'cpu' as const, label: 'CPU', color: '#2a78d6' },
  { key: 'memory' as const, label: 'RAM', color: '#eb6834' },
];

const HEIGHT = 220;
const M = { top: 12, right: 44, bottom: 26, left: 40 };

const timeFmt = (hours: number) =>
  new Intl.DateTimeFormat('de-DE', hours > 24 ? { weekday: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' });

export function MetricsChart({ points, hours, gapMs }: { points: MetricPoint[]; hours: number; gapMs: number }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(320, e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const end = Date.now();
  const start = end - hours * 3_600_000;
  const plotW = width - M.left - M.right;
  const plotH = HEIGHT - M.top - M.bottom;
  const x = (t: number) => M.left + ((t - start) / (end - start)) * plotW;
  const y = (v: number) => M.top + plotH - (Math.min(100, Math.max(0, v)) / 100) * plotH;

  const paths = useMemo(
    () =>
      SERIES.map((s) => {
        let d = '';
        let prevTs: number | null = null;
        for (const p of points) {
          const v = p[s.key];
          if (v == null) {
            prevTs = null;
            continue;
          }
          const gap = prevTs == null || p.ts - prevTs > gapMs;
          d += `${gap ? 'M' : 'L'}${x(p.ts).toFixed(1)},${y(v).toFixed(1)}`;
          prevTs = p.ts;
        }
        return { ...s, d };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, width, hours, gapMs],
  );

  const latest = points.at(-1);
  const fmt = timeFmt(hours);
  const xTicks = Array.from({ length: 5 }, (_, i) => start + ((i + 1) / 6) * (end - start));
  const hp = hover != null ? points[hover] : null;

  function onMove(e: React.MouseEvent<SVGRectElement>) {
    if (!points.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const t = start + ((e.clientX - rect.left) / rect.width) * (end - start);
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(points[i]!.ts - t) < Math.abs(points[best]!.ts - t)) best = i;
    setHover(best);
  }

  return (
    <div ref={wrapRef} className="relative">
      {/* Legende mit aktuellen Werten */}
      <div className="mb-2 flex items-center gap-5 text-xs text-slate-600">
        {SERIES.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 rounded" style={{ background: s.color }} />
            {s.label}
            <span className="font-semibold text-slate-800 tabular-nums">{latest?.[s.key] != null ? `${Math.round(latest[s.key]!)} %` : '–'}</span>
          </span>
        ))}
      </div>

      <svg width={width} height={HEIGHT} role="img" aria-label={`CPU- und RAM-Auslastung der letzten ${hours} Stunden`}>
        {/* Raster */}
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={M.left} x2={M.left + plotW} y1={y(v)} y2={y(v)} stroke="#e2e8f0" strokeWidth={1} />
            <text x={M.left - 6} y={y(v)} dy="0.32em" textAnchor="end" fontSize={10} fill="#64748b">
              {v} %
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={x(t)} y={HEIGHT - 6} textAnchor="middle" fontSize={10} fill="#64748b">
            {fmt.format(t)}
          </text>
        ))}

        {/* Linien */}
        {paths.map((p) => (
          <path key={p.key} d={p.d} fill="none" stroke={p.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}

        {/* Direkte Beschriftung am letzten Punkt */}
        {latest &&
          SERIES.map((s, i) => {
            const v = latest[s.key];
            if (v == null) return null;
            const other = latest[SERIES[1 - i]!.key];
            // Beschriftungen auseinanderhalten, wenn beide Werte nah beieinander liegen
            const nudge = other != null && Math.abs(other - v) < 8 ? (v >= other ? -7 : 7) : 0;
            return (
              <text key={s.key} x={x(latest.ts) + 6} y={y(v) + nudge} dy="0.32em" fontSize={10} fontWeight={600} fill="#334155">
                {s.label}
              </text>
            );
          })}

        {/* Fadenkreuz */}
        {hp && (
          <g pointerEvents="none">
            <line x1={x(hp.ts)} x2={x(hp.ts)} y1={M.top} y2={M.top + plotH} stroke="#94a3b8" strokeWidth={1} />
            {SERIES.map((s) =>
              hp[s.key] != null ? <circle key={s.key} cx={x(hp.ts)} cy={y(hp[s.key]!)} r={4} fill={s.color} stroke="white" strokeWidth={2} /> : null,
            )}
          </g>
        )}
        <rect x={M.left} y={M.top} width={plotW} height={plotH} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
      </svg>

      {hp && (
        <div
          className="pointer-events-none absolute z-10 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs shadow-md"
          style={{ left: Math.min(x(hp.ts) + 12, width - 140), top: 28 }}
        >
          <div className="mb-1 font-semibold text-slate-700">{new Date(hp.ts).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</div>
          {SERIES.map((s) => (
            <div key={s.key} className="flex items-center gap-2 text-slate-600">
              <span className="inline-block size-2 rounded-full" style={{ background: s.color }} />
              {s.label}
              <span className="ml-auto pl-3 font-semibold text-slate-800 tabular-nums">{hp[s.key] != null ? `${hp[s.key]!.toFixed(1)} %` : '–'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Tabellarische Alternative zum Diagramm (Barrierefreiheit, exakte Werte) */
export function MetricsTable({ points }: { points: MetricPoint[] }) {
  const rows = [...points].reverse().slice(0, 200);
  return (
    <div className="max-h-72 overflow-auto rounded border border-slate-200">
      <table className="grid-table">
        <thead>
          <tr>
            <th>Zeitpunkt</th>
            <th className="text-right">CPU</th>
            <th className="text-right">RAM</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.ts}>
              <td className="tabular-nums">{new Date(p.ts).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'medium' })}</td>
              <td className="text-right tabular-nums">{p.cpu != null ? `${p.cpu.toFixed(1)} %` : '–'}</td>
              <td className="text-right tabular-nums">{p.memory != null ? `${p.memory.toFixed(1)} %` : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
