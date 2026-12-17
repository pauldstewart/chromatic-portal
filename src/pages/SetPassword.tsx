import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";

type Stage = "checking" | "ready" | "expired" | "saving";

export function SetPassword() {
  const navigate = useNavigate();
  const { refreshMe } = useSession();
  const [stage, setStage] = useState<Stage>("checking");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [isReset, setIsReset] = useState(false);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      const params = new URLSearchParams(window.location.search);
      const tokenHash = params.get("token_hash");
      const type = params.get("type");
      if (tokenHash && (type === "invite" || type === "recovery")) {
        // Every link is a "recovery" link (so a new one cancels the last); setup=1 marks a first password.
        setIsReset(type === "recovery" && params.get("setup") !== "1");
        // The link works once: verifying it signs the person in for this page.
        const { data, error: err } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
        window.history.replaceState(null, "", "/set-password");
        if (!alive) return;
        if (err || !data.user) {
          setStage("expired");
          return;
        }
        setEmail(data.user.email ?? "");
        setName((data.user.user_metadata?.first_name as string) ?? "");
        setStage("ready");
        return;
      }
      // Came back to the page after the link was used (for example a refresh).
      const { data } = await supabase.auth.getUser();
      if (!alive) return;
      if (data.user) {
        setEmail(data.user.email ?? "");
        setName((data.user.user_metadata?.first_name as string) ?? "");
        setStage("ready");
      } else setStage("expired");
    })();
    return () => {
      alive = false;
    };
  }, []);

  const longEnough = pw.length >= 10;
  const matches = pw.length > 0 && pw === pw2;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!longEnough || !matches) return;
    setError("");
    setStage("saving");
    const { error: err } = await supabase.auth.updateUser({ password: pw });
    if (err) {
      setStage("ready");
      if (/pwned|leaked|breach|weak/i.test(err.message)) setError("That password has turned up in a data leak elsewhere. Choose a different one.");
      else if (/different from the old/i.test(err.message)) setError("Choose a password you haven't used here before.");
      else setError("That didn't work. Try again, or ask an admin for a new link.");
      return;
    }
    await supabase.rpc("mark_password_set");
    await refreshMe();
    navigate("/", { replace: true });
  }

  return (
    <div className="auth-page">
      <div className="brand"><img src="/chromatic-logo.png" alt="Chromatic" width={135} height={22} /><span>Portal</span></div>
      <main className="auth-card">
        {stage === "checking" && <p className="loading">Checking your link…</p>}
        {stage === "expired" && (
          <>
            <h1>This link has run out</h1>
            <p>Password links work once and run out after 24 hours. Ask an admin to make you a new one.</p>
            <Link to="/sign-in" className="btn primary big">Go to sign in</Link>
          </>
        )}
        {(stage === "ready" || stage === "saving") && (
          <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 18 }} noValidate>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <h1>Set your password</h1>
              <p className="muted">
                {isReset
                  ? `Hi${name ? ` ${name}` : ""}. Choose a new password for the Chromatic Portal.`
                  : `Hi${name ? ` ${name}` : ""}. Your Chromatic Portal account is ready. Choose a password to finish setting it up.`}
              </p>
            </div>
            {email && <p className="note info">You'll sign in with <strong>{email}</strong></p>}
            {error && <p className="note bad" role="alert">{error}</p>}
            <label className="field">New password
              <div className="pw-wrap">
                <input type={show ? "text" : "password"} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
                <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}>{show ? "Hide" : "Show"}</button>
              </div>
            </label>
            <label className="field">Type it again
              <input type={show ? "text" : "password"} autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
            </label>
            <div className="checks" aria-live="polite">
              <span><span className={`tick${longEnough ? " on" : ""}`} aria-hidden="true">{longEnough ? "✓" : ""}</span>At least 10 characters</span>
              <span><span className={`tick${matches ? " on" : ""}`} aria-hidden="true">{matches ? "✓" : ""}</span>Both match</span>
              <span className="muted">Three random words is easy to remember and hard to guess.</span>
            </div>
            <button type="submit" className="btn primary big" disabled={!longEnough || !matches || stage === "saving"}>
              {stage === "saving" ? "Saving…" : "Save password and sign in"}
            </button>
          </form>
        )}
      </main>
      <p className="auth-foot">This link works once and runs out after 24 hours. If it has, ask a manager to send a new one.</p>
    </div>
  );
}
