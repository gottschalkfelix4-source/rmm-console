import clsx from 'clsx';
import { Building2, Globe, MapPin } from 'lucide-react';
import type { Tree } from '../api';

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={clsx('relative inline-flex h-4.5 w-8 items-center rounded-full transition', checked ? 'bg-brand-600' : 'bg-slate-300')}
    >
      <span className={clsx('inline-block size-3.5 rounded-full bg-white shadow transition', checked ? 'translate-x-4' : 'translate-x-0.5')} />
    </button>
  );
}

interface Scoped {
  customerId: string | null;
  siteId: string | null;
}

/** Anzeige des Geltungsbereichs einer Regel oder Richtlinie */
export function scopeLabel(r: Scoped, tree: Tree | undefined) {
  if (r.siteId) {
    for (const c of tree?.customers ?? []) {
      const s = c.sites.find((x) => x.id === r.siteId);
      if (s) return { icon: MapPin, text: `${c.name} / ${s.name}` };
    }
    return { icon: MapPin, text: 'Standort' };
  }
  if (r.customerId) return { icon: Building2, text: tree?.customers.find((c) => c.id === r.customerId)?.name ?? 'Kunde' };
  return { icon: Globe, text: 'Service-Organisation (alle)' };
}

/** Auswahl Service-Organisation / Kunde / Standort */
export function ScopeSelect({ id, value, tree, onChange }: { id?: string; value: Scoped; tree: Tree | undefined; onChange: (v: Scoped) => void }) {
  const current = value.siteId ? `site:${value.siteId}` : value.customerId ? `customer:${value.customerId}` : 'so';
  return (
    <select
      id={id}
      className="input"
      value={current}
      onChange={(e) => {
        const [kind, sel] = e.target.value.split(':');
        if (kind === 'site') {
          const c = tree?.customers.find((x) => x.sites.some((s) => s.id === sel));
          onChange({ siteId: sel!, customerId: c?.id ?? null });
        } else if (kind === 'customer') onChange({ customerId: sel!, siteId: null });
        else onChange({ customerId: null, siteId: null });
      }}
    >
      <option value="so">Service-Organisation (alle Geräte)</option>
      {tree?.customers.map((c) => (
        <optgroup key={c.id} label={c.name}>
          <option value={`customer:${c.id}`}>{c.name} – alle Standorte</option>
          {c.sites.map((s) => (
            <option key={s.id} value={`site:${s.id}`}>
              {c.name} / {s.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
