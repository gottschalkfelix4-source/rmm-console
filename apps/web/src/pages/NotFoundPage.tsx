import { Link, useLocation } from 'react-router';
import { CircleHelp } from 'lucide-react';
import { EmptyState } from '../components/ui';

/** Unbekannte Adresse – sichtbar machen statt still zum Dashboard umzuleiten */
export function NotFoundPage() {
  const { pathname } = useLocation();
  return (
    <EmptyState icon={<CircleHelp className="size-10 text-slate-300" />} title="Seite nicht gefunden">
      Unter <code className="rounded bg-slate-100 px-1">{pathname}</code> gibt es keine Seite.{' '}
      <Link to="/" className="text-brand-600 hover:underline">
        Zum Dashboard
      </Link>
    </EmptyState>
  );
}
