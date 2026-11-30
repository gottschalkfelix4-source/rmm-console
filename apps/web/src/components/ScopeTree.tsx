import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Building2, ChevronDown, ChevronRight, Globe, MapPin, Unplug } from 'lucide-react';
import { api, type Tree } from '../api';
import { useScope, type Scope } from '../lib/scope';

/** Kunden-/Standort-Auswahl in der linken Spalte – bestimmt, was alle Ansichten anzeigen. */
export function ScopeTree() {
  const { scope, setScope } = useScope();
  const tree = useQuery({ queryKey: ['tree'], queryFn: api.tree });
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const data: Tree | undefined = tree.data;
  const total = data ? data.customers.reduce((a, c) => a + c.total, 0) + data.unassigned.reduce((a, g) => a + g.total, 0) : 0;
  const online = data ? data.customers.reduce((a, c) => a + c.online, 0) + data.unassigned.reduce((a, g) => a + g.online, 0) : 0;
  const unassignedTotal = data?.unassigned.reduce((a, g) => a + g.total, 0) ?? 0;

  const isActive = (s: Scope) => JSON.stringify(s) === JSON.stringify(scope);

  return (
    <div className="text-[13px]">
      <div className="px-3 pt-3 pb-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">Arbeitsbereich</div>
      <Row
        icon={<Globe className="size-3.5" />}
        label="Service-Organisation"
        count={`${online}/${total}`}
        active={isActive({ level: 'so' })}
        onClick={() => setScope({ level: 'so' })}
        depth={0}
      />
      {data?.customers.map((c) => {
        const open = expanded[c.id] ?? (scope.level === 'site' && scope.customerId === c.id);
        return (
          <div key={c.id}>
            <Row
              icon={<Building2 className="size-3.5" />}
              label={c.name}
              count={`${c.online}/${c.total}`}
              active={isActive({ level: 'customer', customerId: c.id })}
              onClick={() => setScope({ level: 'customer', customerId: c.id })}
              depth={1}
              toggle={c.sites.length > 0 ? { open, onToggle: () => setExpanded((e) => ({ ...e, [c.id]: !open })) } : undefined}
            />
            {open &&
              c.sites.map((s) => (
                <Row
                  key={s.id}
                  icon={<MapPin className="size-3.5" />}
                  label={s.name}
                  count={`${s.online}/${s.total}`}
                  active={isActive({ level: 'site', customerId: c.id, siteId: s.id })}
                  onClick={() => setScope({ level: 'site', customerId: c.id, siteId: s.id })}
                  depth={2}
                />
              ))}
          </div>
        );
      })}
      {unassignedTotal > 0 && (
        <Row
          icon={<Unplug className="size-3.5" />}
          label="Nicht zugeordnet"
          count={String(unassignedTotal)}
          active={isActive({ level: 'unassigned' })}
          onClick={() => setScope({ level: 'unassigned' })}
          depth={1}
          muted
        />
      )}
    </div>
  );
}

function Row({
  icon,
  label,
  count,
  active,
  onClick,
  depth,
  toggle,
  muted,
}: {
  icon: React.ReactNode;
  label: string;
  count: string;
  active: boolean;
  onClick: () => void;
  depth: number;
  toggle?: { open: boolean; onToggle: () => void };
  muted?: boolean;
}) {
  return (
    <div
      className={clsx(
        'group flex cursor-pointer items-center gap-1.5 py-1 pr-3 select-none',
        active ? 'bg-brand-100 font-semibold text-brand-800' : 'text-slate-700 hover:bg-slate-100',
        muted && !active && 'text-slate-500 italic',
      )}
      style={{ paddingLeft: 8 + depth * 14 }}
      onClick={onClick}
    >
      <span
        className="flex size-4 items-center justify-center text-slate-400"
        onClick={(e) => {
          if (toggle) {
            e.stopPropagation();
            toggle.onToggle();
          }
        }}
      >
        {toggle && (toggle.open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />)}
      </span>
      <span className={clsx(active ? 'text-brand-700' : 'text-slate-400')}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="text-[11px] font-normal text-slate-400 tabular-nums">{count}</span>
    </div>
  );
}
