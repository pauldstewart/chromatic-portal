import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { setKeepSignedIn, supabase } from "../lib/supabase";
import { useSession } from "../lib/session";

export function SignIn() {
  const { session, me, blocked, signOut } = useSession();
  const navigate = useNavigate();
  const location = useLocation() as { state?: { from?: string; blocked?: boolean } };
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [keep, setKeep] = useState(localStorage.getItem("portal.keep") === "1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  // Signed in to Auth but archived or not on the employee list: sign out.
  useEffect(() => {
    if (session && blocked) {
      void signOut();
      setError("Your account can't be used right now. Ask a manager.");
    }
  }, [session, blocked, signOut]);

  if (session && me) return <Navigate to={location.state?.from ?? "/"} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setBusy(true);
    setKeepSignedIn(keep);
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (err) {
      if (/banned/i.test(err.message)) setError("Your account can't be used right now. Ask a manager.");
      else if (/rate|too many/i.test(err.message)) setError("Too many tries. Wait a few minutes, then try again.");
      else setError("That email and password don't match. Try again, or use Forgot password?");
      return;
    }
    navigate(location.state?.from ?? "/", { replace: true });
  }

  async function forgot() {
    setError("");
    setInfo("");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) {
      setError("Type your email first, then press Forgot password?");
      return;
    }
    setBusy(true);
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim());
    setBusy(false);
    if (err && /rate|too many|seconds/i.test(err.message)) {
      setError("A link was sent a moment ago. Check your email, or try again in a minute.");
      return;
    }
    // Same message whether or not the address has an account.
    setInfo("If that email has a portal account, a link to choose a new password is on its way.");
  }

  return (
    <div className="auth-page">
      <div className="brand"><img src="/chromatic-logo.png" alt="Chromatic" width={135} height={22} /><span>Portal</span></div>
      <main className="auth-card">
        <h1>Sign in</h1>
        {error && <p className="note bad" role="alert">{error}</p>}
        {info && <p className="note ok" role="status">{info}</p>}
        <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 16 }} noValidate>
          <label className="field">Email
            <input type="email" autoComplete="username" inputMode="email" placeholder="name@example.com"
              value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="field">Password
            <div className="pw-wrap">
              <input type={show ? "text" : "password"} autoComplete="current-password"
                value={password} onChange={(e) => setPassword(e.target.value)} />
              <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}>
                {show ? "Hide" : "Show"}
              </button>
            </div>
          </label>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />Keep me signed in</label>
            <button type="button" className="btn link" onClick={() => void forgot()} disabled={busy}>Forgot password?</button>
          </div>
          <button type="submit" className="btn primary big" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
      </main>
      <p className="auth-foot">No account yet? A manager sets it up, then you get an email to choose your password.</p>
    </div>
  );
}
