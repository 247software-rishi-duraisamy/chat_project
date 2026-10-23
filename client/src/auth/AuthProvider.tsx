import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { LoginRequest, PublicUser, RegisterRequest } from '@letschat/shared';
import { authApi, refreshSession } from '@/lib/api';

export type AuthState =
  { status: 'loading' } | { status: 'guest' } | { status: 'authenticated'; user: PublicUser };

interface AuthContextValue {
  state: AuthState;
  login(input: LoginRequest): Promise<void>;
  register(input: RegisterRequest): Promise<void>;
  logout(): Promise<void>;
  /** Gets new tokens. Returns false and logs the user out when the session has ended. */
  renewSession(): Promise<boolean>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    authApi.me().then(
      ({ user }) => active && setState({ status: 'authenticated', user }),
      () => active && setState({ status: 'guest' }),
    );
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (input: LoginRequest) => {
    const { user } = await authApi.login(input);
    setState({ status: 'authenticated', user });
  }, []);

  const register = useCallback(async (input: RegisterRequest) => {
    const { user } = await authApi.register(input);
    setState({ status: 'authenticated', user });
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setState({ status: 'guest' });
    }
  }, []);

  const renewSession = useCallback(async () => {
    const renewed = await refreshSession();
    if (!renewed) setState({ status: 'guest' });
    return renewed;
  }, []);

  const value = useMemo(
    () => ({ state, login, register, logout, renewSession }),
    [state, login, register, logout, renewSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
