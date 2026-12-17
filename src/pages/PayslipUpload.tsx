import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { formatShort } from "../lib/dates";
import { matchFile, showMonth, showTaxYear, type MatchPerson } from "../lib/payslips";
import { openPayslipFile } from "../lib/payslipFile";

type Kind = "payslip" | "p60";
type Person = MatchPerson & { archived_at: string | null };
type Item = {
  key: string;
  file: File;
  personId: string;
  by: string;
  state: "ready" | "sending" | "sent" | "failed";
  message?: string;
};
type Sent = {
  id: string; employee_id: string; period: string; sent_at: string; first_opened_at: string | null;
  pulled_back_at: string | null; original_filename: string | null;
};

const MAX_BYTES = 10 * 1024 * 1024;
const day = (ts: string) => formatShort(new Date(ts).toLocaleDateString("en-CA", { timeZone: "Europe/London" }));

function londonToday() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
}
/** The last 15 months, newest first, as "YYYY-MM-01". */
function monthChoices(): string[] {
  const [y, m] = londonToday().split("-").map(Number);
  return Array.from({ length: 15 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i + 1, 1)); // next month first, for early uploads
    return d.toISOString().slice(0, 10);
  });
}
/** Tax years, the one most recently ended first ("2025-26" in May 2026). */
function taxYearChoices(): string[] {
  const [y, m] = londonToday().split("-").map(Number);
  const lastEnded = m >= 4 ? y - 1 : y - 2;
  return [lastEnded + 1, lastEnded, lastEnded - 1, lastEnded - 2].map((s) => `${s}-${String((s + 1) % 100).padStart(2, "0")}`);
}

/** Payroll sends payslips and P60s. Only payroll reaches this page (and the row rules enforce it). */
export function PayslipUpload() {
  const [kind, setKind] = useState<Kind>("payslip");
  const months = useMemo(monthChoices, []);
  const years = useMemo(taxYearChoices, []);
  const [month, setMonth] = useState(months[1]);
  const [taxYear, setTaxYear] = useState(years[1]);
  const period = kind === "payslip" ? month : taxYear;

  const [people, setPeople] = useState<Person[] | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const [sent, setSent] = useState<Sent[]>([]);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void supabase.from("employees").select("id, first_name, last_name, employee_number, archived_at")
      .order("first_name").then(({ data }) => setPeople((data as Person[]) ?? []));
  }, []);
  const active = useMemo(() => (people ?? []).filter((p) => !p.archived_at), [people]);
  const nameOf = useCallback((id: string) => {
    const p = people?.find((x) => x.id === id);
    return p ? `${p.first_name} ${p.last_name}`.trim() : "Someone";
  }, [people]);

  const loadSent = useCallback(async () => {
    const { data } = kind === "payslip"
      ? await supabase.from("payslips").select("id, employee_id, period:pay_month, sent_at, first_opened_at, pulled_back_at, original_filename")
        .not("sent_at", "is", null).order("pay_month", { ascending: false }).order("sent_at", { ascending: false }).limit(600)
      : await supabase.from("year_end_forms").select("id, employee_id, period:tax_year, sent_at, first_opened_at, pulled_back_at, original_filename")
        .not("sent_at", "is", null).order("tax_year", { ascending: false }).order("sent_at", { ascending: false }).limit(600);
    setSent((data as Sent[]) ?? []);
  }, [kind]);
  useEffect(() => void loadSent(), [loadSent]);

  // Changing between payslips and P60s starts the list again.
  useEffect(() => { setItems([]); setRejected([]); setDone(""); setError(""); }, [kind]);

  function addFiles(list: FileList | null) {
    if (!list || !people) return; // matching needs the staff list
    setDone(""); setError("");
    const bad: string[] = [];
    const added: Item[] = [];
    for (const file of Array.from(list)) {
      const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      if (!pdf) { bad.push(`${file.name}: only PDF files can be sent.`); continue; }
      if (file.size > MAX_BYTES) { bad.push(`${file.name}: bigger than 10 MB.`); continue; }
      if (items.some((i) => i.state !== "sent" && i.file.name === file.name && i.file.size === file.size)) continue;
      const m = matchFile(file.name, active);
      added.push({ key: crypto.randomUUID(), file, personId: m.person?.id ?? "", by: m.by, state: "ready" });
    }
    setItems((cur) => [...cur, ...added]);
    setRejected(bad);
  }

  const live = useMemo(() => new Set(sent.filter((s) => s.period === period && !s.pulled_back_at).map((s) => s.employee_id)), [sent, period]);
  const label = kind === "payslip" ? showMonth(month) : `${showTaxYear(taxYear)} P60`;

  /** Why a file can't go yet, or null if it's ready. */
  function problem(item: Item): string | null {
    if (item.state === "sent") return null;
    if (!item.personId) return item.by;
    if (live.has(item.personId)) return `${nameOf(item.personId)} already has a ${label}${kind === "payslip" ? " payslip" : ""}. Pull that one back first.`;
    if (items.some((i) => i !== item && i.personId === item.personId && i.state !== "sent")) return `Two files for ${nameOf(item.personId)}. Remove one.`;
    return null;
  }

  const waiting = items.filter((i) => i.state !== "sent");
  const ready = waiting.filter((i) => !problem(i));
  const heldBack = waiting.length - ready.length;

  function preview(item: Item) {
    const url = URL.createObjectURL(item.file);
    window.open(url, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  async function send() {
    setBusy(true); setError(""); setDone("");
    let ok = 0;
    for (const item of ready) {
      setItems((cur) => cur.map((i) => (i.key === item.key ? { ...i, state: "sending", message: undefined } : i)));
      const path = `${item.personId}/${crypto.randomUUID()}.pdf`;
      const up = await supabase.storage.from("payslips").upload(path, item.file, { contentType: "application/pdf", upsert: false });
      let message: string | undefined;
      if (up.error) {
        message = "The file didn't upload. Try again.";
      } else {
        const row = { employee_id: item.personId, file_path: path, original_filename: item.file.name, sent_at: new Date().toISOString() };
        const ins = kind === "payslip"
          ? await supabase.from("payslips").insert({ ...row, pay_month: month })
          : await supabase.from("year_end_forms").insert({ ...row, tax_year: taxYear });
        if (ins.error) {
          await supabase.storage.from("payslips").remove([path]);
          message = /duplicate/i.test(ins.error.message)
            ? `${nameOf(item.personId)} already has one for ${label}. Pull that one back first.`
            : "It didn't send. Try again.";
        }
      }
      if (!message) ok += 1;
      setItems((cur) => cur.map((i) => (i.key === item.key ? { ...i, state: message ? "failed" : "sent", message } : i)));
    }
    setBusy(false);
    await loadSent();
    if (ok) setDone(`${ok} sent. Each person sees it on their Payslips page${kind === "payslip" ? " and on Home" : ""}.`);
    if (ok < ready.length) setError("Some files didn't send. They're still in the list.");
  }

  async function pullBack(s: Sent) {
    if (!window.confirm(`Pull back ${nameOf(s.employee_id)}'s ${kind === "payslip" ? `${showMonth(s.period)} payslip` : `${showTaxYear(s.period)} P60`}? They won't see it any more. You can send the right one after.`)) return;
    setError("");
    const { error: e } = kind === "payslip"
      ? await supabase.from("payslips").update({ pulled_back_at: new Date().toISOString() }).eq("id", s.id)
      : await supabase.from("year_end_forms").update({ pulled_back_at: new Date().toISOString() }).eq("id", s.id);
    if (e) setError("That didn't work. Try again.");
    await loadSent();
  }

  async function view(s: Sent) {
    setError("");
    const p = await openPayslipFile(kind, s.id, "view");
    if (p) setError(p);
  }

  const groups = useMemo(() => {
    const map = new Map<string, Sent[]>();
    for (const s of sent) map.set(s.period, [...(map.get(s.period) ?? []), s]);
    // Live ones first, by name; pulled-back ones after.
    return [...map.entries()].map(([g, rows]) => [g, rows.sort((x, y) =>
      Number(!!x.pulled_back_at) - Number(!!y.pulled_back_at) || nameOf(x.employee_id).localeCompare(nameOf(y.employee_id)))] as const);
  }, [sent, nameOf]);

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <Link to="/payslips" className="back">← Payslips</Link>
          <h1>Upload payslips</h1>
        </div>
      </div>
      {error && <p className="note bad" role="alert">{error}</p>}
      {done && <p className="note ok" role="status">{done}</p>}

      <section className="card" aria-labelledby="up-title">
        <h2 id="up-title" className="sr-only">Send files</h2>
        <div className="fields" style={{ alignItems: "flex-end" }}>
          <div className="field" style={{ flex: "0 1 260px" }}>
            <span>What you're sending</span>
            <div className="toggle">
              <button type="button" aria-pressed={kind === "payslip"} onClick={() => setKind("payslip")}>Payslips</button>
              <button type="button" aria-pressed={kind === "p60"} onClick={() => setKind("p60")}>P60s</button>
            </div>
          </div>
          {kind === "payslip" ? (
            <label className="field" style={{ flex: "0 1 220px" }}>Month
              <select value={month} onChange={(e) => setMonth(e.target.value)} disabled={busy}>
                {months.map((m) => <option key={m} value={m}>{showMonth(m)}</option>)}
              </select>
            </label>
          ) : (
            <label className="field" style={{ flex: "0 1 220px" }}>Tax year
              <select value={taxYear} onChange={(e) => setTaxYear(e.target.value)} disabled={busy}>
                {years.map((y) => <option key={y} value={y}>{showTaxYear(y)}</option>)}
              </select>
            </label>
          )}
        </div>

        <div
          className={`drop${dragging ? " on" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
        >
          <p><strong>Drop the PDFs here</strong> <span className="muted">or</span></p>
          <button type="button" className="btn" onClick={() => input.current?.click()} disabled={busy || !people}>{people ? "Choose files" : "Loading…"}</button>
          <input ref={input} type="file" accept="application/pdf,.pdf" multiple hidden
            onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          <p className="small muted">One PDF per person. Each file is matched by the person's first and last name in the file name.</p>
        </div>
        {rejected.length > 0 && (
          <div className="note bad">{rejected.map((r) => <p key={r}>{r}</p>)}</div>
        )}

        {items.length > 0 && (
          <>
            <div className="table-box">
              <table className="t">
                <thead><tr><th scope="col">File</th><th scope="col">For</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {items.map((item) => {
                    const p = problem(item);
                    return (
                      <tr key={item.key}>
                        <th scope="row" style={{ wordBreak: "break-all", fontWeight: 500 }}>
                          {item.file.name}
                          <span className="small" style={{ display: "block", fontWeight: 600 }}>
                            {item.state === "sent" ? <span className="status-approved">Sent</span>
                              : item.state === "sending" ? <span className="muted">Sending…</span>
                              : item.message ? <span className="status-declined" style={{ color: "var(--red)" }}>{item.message}</span>
                              : p ? <span style={{ color: "var(--amber)" }}>Kept back: {p}</span>
                              : <span className="muted" style={{ fontWeight: 400 }}>{item.by}</span>}
                          </span>
                        </th>
                        <td style={{ minWidth: 160 }}>
                          {item.state === "sent" ? nameOf(item.personId) : (
                            <label className="field"><span className="sr-only">Who it's for</span>
                              <select value={item.personId} disabled={busy}
                                onChange={(e) => setItems((cur) => cur.map((i) => (i.key === item.key ? { ...i, personId: e.target.value, by: e.target.value ? "Picked by you" : "Pick who it's for", state: "ready", message: undefined } : i)))}>
                                <option value="">Pick who it's for</option>
                                {active.map((x) => <option key={x.id} value={x.id}>{x.first_name} {x.last_name}{x.employee_number ? ` (${x.employee_number})` : ""}</option>)}
                              </select>
                            </label>
                          )}
                        </td>
                        <td>
                          <div className="decide">
                            <button type="button" className="btn link" onClick={() => preview(item)}>Preview</button>
                            {item.state !== "sent" && (
                              <button type="button" className="btn link" disabled={busy}
                                onClick={() => setItems((cur) => cur.filter((i) => i.key !== item.key))}>Remove</button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="card-head">
              <p className="small muted">
                {waiting.length === 0 ? "All sent." : heldBack > 0
                  ? `${heldBack} kept back until you sort them. Only the ready ones send.`
                  : "Check each one with Preview before you send."}
              </p>
              <button type="button" className="btn primary" disabled={busy || ready.length === 0} onClick={() => void send()}>
                {busy ? "Sending…" : `Send ${ready.length} now${heldBack ? `, keep ${heldBack} back` : ""}`}
              </button>
            </div>
          </>
        )}
      </section>

      <section className="card" aria-labelledby="earlier-title">
        <h2 id="earlier-title">{kind === "payslip" ? "Payslips sent" : "P60s sent"}</h2>
        {groups.length === 0 ? <p className="muted">Nothing sent yet.</p> : groups.map(([g, rows]) => {
          const liveRows = rows.filter((r) => !r.pulled_back_at);
          const opened = liveRows.filter((r) => r.first_opened_at).length;
          return (
            <details key={g} className="sent-group" open={g === period}>
              <summary>
                <strong>{kind === "payslip" ? showMonth(g) : showTaxYear(g)}</strong>
                <span className="small muted"> · {liveRows.length} sent · opened {opened} of {liveRows.length}</span>
              </summary>
              <div className="list">
                {rows.map((r) => (
                  <div className="list-row" key={r.id}>
                    <span>
                      <strong style={{ fontWeight: 600 }}>{nameOf(r.employee_id)}</strong>
                      <span className="small muted" style={{ display: "block" }}>
                        {r.pulled_back_at ? "Pulled back" : `Sent ${day(r.sent_at)} · ${r.first_opened_at ? `opened ${day(r.first_opened_at)}` : "not opened yet"}`}
                      </span>
                    </span>
                    {!r.pulled_back_at && (
                      <span className="decide">
                        <button type="button" className="btn link" onClick={() => void view(r)}>View</button>
                        <button type="button" className="btn link" style={{ color: "var(--red)" }} onClick={() => void pullBack(r)}>Pull back</button>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </details>
          );
        })}
      </section>
    </main>
  );
}
