import {createContext, useCallback, useContext, useEffect, useMemo, useState} from "react";
import type {ReactNode} from "react";
import {api, ApiError, setApiAuthToken} from "../services/api";
import type {AuthSession} from "../types/api";

/** "unavailable": the API is up but its database is not (503 PRIVATE_API_UNAVAILABLE). */
export type AuthStatus = "loading" | "authenticated" | "unauthenticated" | "error" | "unavailable";
interface AuthValue {
  status: AuthStatus;
  session?: AuthSession;
  /** Survives the loading screen that unmounts the login button during sign-in. */
  loginError?: string;
  signIn: (credential: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Re-checks the session, e.g. after the database comes back. */
  retry: () => Promise<void>;
}

export function isDatabaseUnavailable(error: unknown): boolean {
  return error instanceof ApiError && error.code === "PRIVATE_API_UNAVAILABLE";
}

function loginErrorMessage(error: unknown): string {
  if (isDatabaseUnavailable(error)) return "Banco temporariamente indisponível. Use o modo visitante ou tente novamente em instantes.";
  if (error instanceof ApiError && (error.status === 0 || error.status >= 500)) return "Servidor indisponível no momento. Tente novamente em instantes.";
  return "Não foi possível entrar com o Google.";
}

const AuthContext = createContext<AuthValue | undefined>(undefined);
const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
const testMode = import.meta.env.MODE === "test";

export function AuthProvider({children}: {children: ReactNode}) {
  const [status, setStatus] = useState<AuthStatus>(testMode ? "authenticated" : clientId ? "loading" : "unauthenticated");
  const [session, setSession] = useState<AuthSession>();
  const [loginError, setLoginError] = useState<string>();

  const checkSession = useCallback(async () => {
    try {
      const value = await api.currentUser();
      setSession(value); setStatus("authenticated");
    } catch (error) {
      setApiAuthToken(undefined);
      // A database outage is not a logout: show it instead of the login button.
      setStatus(isDatabaseUnavailable(error) ? "unavailable" : "unauthenticated");
    }
  }, []);

  useEffect(() => {
    if (testMode || !clientId) return;
    void checkSession();
  }, [checkSession]);

  useEffect(() => {
    if (testMode) return;
    const expire = () => { setApiAuthToken(undefined); setSession(undefined); setStatus("unauthenticated"); };
    window.addEventListener("employee-routes-auth-expired", expire);
    return () => window.removeEventListener("employee-routes-auth-expired", expire);
  }, []);

  const value = useMemo<AuthValue>(() => ({
    status,
    session,
    loginError,
    signIn: async (credential) => {
      setStatus("loading");
      setLoginError(undefined);
      try {
        const value = await api.googleLogin(credential);
        setSession(value);
        setStatus("authenticated");
      } catch (error) { setLoginError(loginErrorMessage(error)); setStatus(isDatabaseUnavailable(error) ? "unavailable" : "error"); throw error; }
    },
    signOut: async () => {
      try { await api.logout(); } finally { setApiAuthToken(undefined); setSession(undefined); setStatus(testMode ? "authenticated" : "unauthenticated"); }
    },
    retry: async () => {
      setStatus("loading");
      await checkSession();
    },
  }), [checkSession, loginError, session, status]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

