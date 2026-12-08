import {AlertTriangle, RefreshCw, Route} from "lucide-react";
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
  return <div className="auth-screen"><main className="auth-card">
    <div className="auth-brand"><span className="brand-mark" aria-hidden="true"><Route size={19} strokeWidth={2.4} /></span>
      <h1 className="auth-title">Employee Routes</h1></div>
    <p className="auth-lead">Organize o transporte dos seus funcionários.</p>
    {databaseUnavailable
      // No Google button here: signing in would fail the same way and look like a login loop.
      ? <>
          <div className="auth-alert" role="alert">
            <AlertTriangle size={18} aria-hidden="true" />
            <div><strong>Banco temporariamente indisponível</strong>
              <p>O login e os dados salvos voltam assim que o banco responder. Enquanto isso, o modo visitante funciona normalmente.</p></div>
          </div>
          <button type="button" className="button button-secondary auth-wide" onClick={onRetry}><RefreshCw size={15} aria-hidden="true" />Tentar novamente</button>
        </>
      : <div className="auth-google"><GoogleLoginButton /></div>}
    <div className="auth-divider"><span>ou</span></div>
    {/* With the database down, guest mode is the way in, so it becomes the primary action. */}
    <button type="button" className={`button ${databaseUnavailable ? "button-primary" : "button-secondary"} auth-wide guest-entry-button`} onClick={onEnterGuest} disabled={guestLoading}>{guestLoading ? "Abrindo modo visitante..." : "Entrar como visitante"}</button>
    {guestError && <p className="form-error" role="alert">{guestError}</p>}
    <p className="auth-note">Explore com dados fictícios salvos somente neste navegador.</p>
  </main></div>;
}
