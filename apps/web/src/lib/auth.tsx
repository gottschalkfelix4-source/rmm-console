import { createContext, useContext, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type User } from '../api';

interface AuthState {
  user: User | null;
  loading: boolean;
  /** Backend nicht erreichbar (kein 401) */
  error: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return (await api.me()).user;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: Infinity,
    // 401 wird oben zu null; andere Fehler (Backend startet gerade neu o. ä.) erneut versuchen
    retry: 5,
    retryDelay: 1000,
  });

  const value: AuthState = {
    user: me.data ?? null,
    loading: me.isLoading,
    error: me.isError,
    login: async (email, password) => {
      const { user } = await api.login(email, password);
      qc.setQueryData(['me'], user);
    },
    logout: async () => {
      await api.logout();
      qc.clear();
      qc.setQueryData(['me'], null);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth außerhalb von AuthProvider');
  return ctx;
}
