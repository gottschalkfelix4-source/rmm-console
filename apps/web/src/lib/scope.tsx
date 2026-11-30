import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

/**
 * Aktueller Arbeitsbereich wie in MSP-Konsolen üblich:
 * Service-Organisation (alles) → Kunde → Standort. Alle Ansichten filtern danach.
 */
export type Scope =
  | { level: 'so' }
  | { level: 'customer'; customerId: string }
  | { level: 'site'; customerId: string; siteId: string }
  | { level: 'unassigned' };

interface ScopeState {
  scope: Scope;
  setScope: (s: Scope) => void;
}

const STORAGE_KEY = 'rmm.scope';
const ScopeContext = createContext<ScopeState | null>(null);

function load(): Scope {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as Scope;
  } catch {
    /* ignorieren */
  }
  return { level: 'so' };
}

export function ScopeProvider({ children }: { children: ReactNode }) {
  const [scope, setScope] = useState<Scope>(load);
  useEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(scope)), [scope]);
  return <ScopeContext.Provider value={{ scope, setScope }}>{children}</ScopeContext.Provider>;
}

export function useScope() {
  const ctx = useContext(ScopeContext);
  if (!ctx) throw new Error('useScope außerhalb von ScopeProvider');
  return ctx;
}

/** Query-Parameter für die Geräte-API passend zum Scope */
export function scopeQuery(scope: Scope) {
  switch (scope.level) {
    case 'customer':
      return { customerId: scope.customerId };
    case 'site':
      return { siteId: scope.siteId };
    case 'unassigned':
      return { scope: 'unassigned' as const };
    default:
      return {};
  }
}
