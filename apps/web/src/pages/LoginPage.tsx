import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth';
import { ErrorBox, Spinner } from '../components/ui';

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  return (
    <div className="flex h-full items-center justify-center bg-gradient-to-br from-brand-950 via-brand-900 to-brand-700 p-4">
      <form
        className="panel w-full max-w-sm overflow-hidden shadow-2xl"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await login(email, password);
            navigate('/');
          } catch (err) {
            setError(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="bg-brand-950 px-6 py-5 text-white">
          <div className="flex items-center gap-2 text-lg font-semibold">
            <span className="flex size-7 items-center justify-center rounded bg-brand-600 text-sm font-bold">R</span>
            RMM Console
          </div>
          <div className="mt-1 text-xs text-white/60">Remote Monitoring & Management</div>
        </div>
        <div className="space-y-4 p-6">
          <ErrorBox error={error} />
          <div>
            <label className="label" htmlFor="email">
              E-Mail
            </label>
            <input id="email" type="email" className="input" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="password">
              Passwort
            </label>
            <input
              id="password"
              type="password"
              className="input"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary w-full justify-center py-2" disabled={busy}>
            {busy && <Spinner className="text-white" />} Anmelden
          </button>
        </div>
      </form>
    </div>
  );
}
