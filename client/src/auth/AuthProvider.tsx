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
import { authApi, isUnreachable, refreshSession } from '@/lib/api';

export type AuthState =
  | { status: 'loading' }
  | { status: 'guest' }
  /** The server did not answer at the start, so the login state is not known. */
  | { status: 'offline' }
  | { status: 'authenticated'; user: PublicUser };

interface AuthContextValue {
  state: AuthState;
  login(input: LoginRequest): Promise<void>;
  register(input: RegisterRequest): Promise<void>;
  logout(): Promise<void>;
  updateProfile(displayName: string): Promise<void>;
  /**
   * Gets new tokens. Returns false and logs the user out when the session has ended. Returns false
   * without a logout when the server cannot be reached.
   */
  renewSession(): Promise<boolean>;
  /** Checks the session again, after the state "offline". */
  retry(): Promise<void>;
}

/** Asks the server for the logged-in user. */
async function sessionState(): Promise<AuthState> {
  try {
    return { status: 'authenticated', user: (await authApi.me()).user };
  } catch (err) {
    return { status: isUnreachable(err) ? 'offline' : 'guest' };
  }
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    void sessionState().then((next) => active && setState(next));
    return () => {
      active = false;
    };
  }, []);

  const retry = useCallback(async () => {
    setState({ status: 'loading' });
    setState(await sessionState());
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

  const updateProfile = useCallback(async (displayName: string) => {
    const { user } = await authApi.updateProfile({ displayName });
    setState({ status: 'authenticated', user });
  }, []);

  const renewSession = useCallback(async () => {
    try {
      const renewed = await refreshSession();
      if (!renewed) setState({ status: 'guest' });
      return renewed;
    } catch (err) {
      // No answer from the server: the session can still be valid, so stay logged in.
      if (!isUnreachable(err)) throw err;
      return false;
    }
  }, []);

  const value = useMemo(
    () => ({ state, login, register, logout, updateProfile, renewSession, retry }),
    [state, login, register, logout, updateProfile, renewSession, retry],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
