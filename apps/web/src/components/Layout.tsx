import { NavLink, Outlet, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Activity,
  ChartColumn,
  ChevronRight,
  LayoutDashboard,
  LogOut,
  Monitor,
  Package,
  ScrollText,
  Settings,
  TriangleAlert,
  Users,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../lib/auth';
import { useLiveEvents } from '../lib/events';
import { scopeQuery, useScope } from '../lib/scope';
import { ScopeTree } from './ScopeTree';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  planned?: boolean;
  badge?: 'alerts';
}

const NAV: { title: string; items: NavItem[] }[] = [
  {
    title: 'Ansichten',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/issues', label: 'Aktive Probleme', icon: TriangleAlert, badge: 'alerts' },
      { to: '/devices', label: 'Alle Geräte', icon: Monitor },
    ],
  },
  {
    title: 'Konfiguration',
    items: [
      { to: '/customers', label: 'Kunden & Standorte', icon: Settings },
      { to: '/monitoring', label: 'Monitoring', icon: Activity },
      { to: '/patches', label: 'Patch-Management', icon: Package, planned: true },
      { to: '/scripts', label: 'Skripte & Automatisierung', icon: ScrollText, planned: true },
    ],
  },
  {
    title: 'Berichte & Verwaltung',
    items: [
      { to: '/reports', label: 'Berichte', icon: ChartColumn, planned: true },
      { to: '/users', label: 'Benutzer & Rollen', icon: Users, planned: true },
    ],
  },
];

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const meshConnected = useLiveEvents(!!user);
  const { scope } = useScope();
  const openAlerts = useQuery({ queryKey: ['alerts', { ...scopeQuery(scope), status: 'open', nav: true }], queryFn: () => api.alerts({ ...scopeQuery(scope), status: 'open' }) });
  const alertCounts = {
    failed: openAlerts.data?.alerts.filter((a) => a.severity === 'failed').length ?? 0,
    total: openAlerts.data?.alerts.length ?? 0,
  };

  return (
    <div className="flex h-full flex-col">
      {/* Kopfleiste */}
      <header className="flex h-11 shrink-0 items-center gap-4 bg-brand-950 px-4 text-white shadow">
        <div className="flex items-center gap-2 font-semibold tracking-wide">
          <span className="flex size-6 items-center justify-center rounded bg-brand-600 text-xs font-bold">R</span>
          RMM Console
        </div>
        <ScopeBreadcrumb />
        <div className="ml-auto flex items-center gap-4 text-xs">
          <span className="flex items-center gap-1.5 text-white/80" title="Verbindung zur Remote-Engine (MeshCentral)">
            <span
              className={clsx(
                'size-2 rounded-full',
                meshConnected === null ? 'bg-slate-400' : meshConnected ? 'bg-emerald-400' : 'bg-red-400',
              )}
            />
            Engine {meshConnected === null ? '…' : meshConnected ? 'verbunden' : 'getrennt'}
          </span>
          <span className="text-white/60">|</span>
          <span className="text-white/90">{user?.name}</span>
          <button
            className="flex items-center gap-1 rounded px-2 py-1 text-white/80 hover:bg-white/10 hover:text-white"
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
          >
            <LogOut className="size-3.5" /> Abmelden
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Linke Spalte: Scope + Navigation */}
        <aside className="flex w-64 shrink-0 flex-col overflow-y-auto border-r border-slate-200 bg-white">
          <ScopeTree />
          <nav className="mt-2 border-t border-slate-200 pb-4">
            {NAV.map((section) => (
              <div key={section.title}>
                <div className="px-3 pt-4 pb-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  {section.title}
                </div>
                {section.items.map((item) =>
                  item.planned ? (
                    <div
                      key={item.to}
                      className="flex cursor-default items-center gap-2.5 px-4 py-1.5 text-slate-400"
                      title="Geplant – noch nicht umgesetzt"
                    >
                      <item.icon className="size-4" />
                      <span className="flex-1">{item.label}</span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold">geplant</span>
                    </div>
                  ) : (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      className={({ isActive }) =>
                        clsx(
                          'flex items-center gap-2.5 border-l-3 px-4 py-1.5',
                          isActive
                            ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800'
                            : 'border-transparent text-slate-700 hover:bg-slate-50',
                        )
                      }
                    >
                      <item.icon className="size-4" />
                      <span className="flex-1">{item.label}</span>
                      {item.badge === 'alerts' && alertCounts.total > 0 && (
                        <span
                          className={clsx(
                            'rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums',
                            alertCounts.failed ? 'bg-fail' : 'bg-amber-600',
                          )}
                          title={`${alertCounts.failed} Fehler, ${alertCounts.total - alertCounts.failed} Warnungen`}
                        >
                          {alertCounts.total}
                        </span>
                      )}
                    </NavLink>
                  ),
                )}
              </div>
            ))}
          </nav>
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** Zeigt den aktuellen Arbeitsbereich als Pfad: Service-Organisation › Kunde › Standort */
function ScopeBreadcrumb() {
  const { scope, setScope } = useScope();
  const tree = useQuery({ queryKey: ['tree'], queryFn: api.tree });
  const customer =
    scope.level === 'customer' || scope.level === 'site'
      ? tree.data?.customers.find((c) => c.id === scope.customerId)
      : undefined;
  const site = scope.level === 'site' ? customer?.sites.find((s) => s.id === scope.siteId) : undefined;

  const crumb = 'rounded px-1.5 py-0.5 hover:bg-white/10';
  return (
    <div className="flex items-center gap-1 text-xs text-white/70">
      <button className={crumb} onClick={() => setScope({ level: 'so' })}>
        Service-Organisation
      </button>
      {scope.level === 'unassigned' && (
        <>
          <ChevronRight className="size-3" />
          <span className="font-semibold text-white">Nicht zugeordnet</span>
        </>
      )}
      {customer && (
        <>
          <ChevronRight className="size-3" />
          <button
            className={clsx(crumb, !site && 'font-semibold text-white')}
            onClick={() => setScope({ level: 'customer', customerId: customer.id })}
          >
            {customer.name}
          </button>
        </>
      )}
      {site && (
        <>
          <ChevronRight className="size-3" />
          <span className="font-semibold text-white">{site.name}</span>
        </>
      )}
    </div>
  );
}
