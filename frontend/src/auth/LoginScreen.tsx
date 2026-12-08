import {GoogleLoginButton} from "./GoogleLoginButton";

interface LoginScreenProps {
  /** The API answered 503 PRIVATE_API_UNAVAILABLE: the database is down, guest mode still works. */
  databaseUnavailable: boolean;
  onRetry: () => void;
  onEnterGuest: () => void;
  guestLoading: boolean;
  guestError?: string | undefined;
}

export function LoginScreen({databaseUnavailable, onRetry, onEnterGuest, guestLoading, guestError}: LoginScreenProps) {
  return <div className="auth-screen"><div className="auth-card">
    <div className="brand-name">Employee Routes</div>
    <p>Organize o transporte dos seus funcionários.</p>
    {databaseUnavailable
      // No Google button here: signing in would fail the same way and look like a login loop.
      ? <div className="form-error" role="alert">
          <strong>Banco temporariamente indisponível</strong>
          <p>O login e os dados salvos voltam assim que o banco responder. Enquanto isso, o modo visitante funciona normalmente.</p>
          <button type="button" className="button button-secondary" onClick={onRetry}>Tentar novamente</button>
        </div>
      : <GoogleLoginButton />}
    <div className="auth-divider"><span>ou</span></div>
    <button type="button" className="button button-secondary guest-entry-button" onClick={onEnterGuest} disabled={guestLoading}>{guestLoading ? "Abrindo modo visitante..." : "Entrar como visitante"}</button>
    {guestError && <p className="form-error" role="alert">{guestError}</p>}
    <p className="auth-note">Explore com dados fictícios salvos somente neste navegador.</p>
  </div></div>;
}
