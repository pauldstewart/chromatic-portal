import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { formatShort } from "../lib/dates";
import { showMonth, showTaxYear, taxYearOfMonth } from "../lib/payslips";
import { openPayslipFile } from "../lib/payslipFile";

type Slip = { id: string; pay_month: string; sent_at: string; first_opened_at: string | null };
type Form = { id: string; tax_year: string; form: string; sent_at: string; first_opened_at: string | null };

const day = (ts: string) => formatShort(new Date(ts).toLocaleDateString("en-CA", { timeZone: "Europe/London" }));

/** Each person's own payslips and P60s. Row rules let them read only their own, once sent. */
export function Payslips() {
  const { me } = useSession();
  const [slips, setSlips] = useState<Slip[] | null>(null);
  const [forms, setForms] = useState<Form[]>([]);
  const [year, setYear] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [question, setQuestion] = useState(false);

  const load = useCallback(async () => {
    if (!me) return;
    const [s, f] = await Promise.all([
      supabase.from("payslips").select("id, pay_month, sent_at, first_opened_at")
        .eq("employee_id", me.id).not("sent_at", "is", null).is("pulled_back_at", null).order("pay_month", { ascending: false }),
      supabase.from("year_end_forms").select("id, tax_year, form, sent_at, first_opened_at")
        .eq("employee_id", me.id).not("sent_at", "is", null).is("pulled_back_at", null).order("tax_year", { ascending: false }),
    ]);
    setSlips((s.data as Slip[]) ?? []);
    setForms((f.data as Form[]) ?? []);
  }, [me]);
  useEffect(() => void load(), [load]);

  const years = useMemo(() => [...new Set((slips ?? []).map((s) => taxYearOfMonth(s.pay_month)))], [slips]);
  const shownYear = year ?? years[0] ?? null;
  const shown = (slips ?? []).filter((s) => shownYear && taxYearOfMonth(s.pay_month) === shownYear);

  async function open(kind: "payslip" | "p60", id: string, action: "view" | "download") {
    setError("");
    const problem = await openPayslipFile(kind, id, action);
    if (problem) setError(problem);
    else load();
  }

  if (!me) return null;
  return (
    <main className="page">
      <div className="page-head">
        <h1>Payslips</h1>
        <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
          {years.length > 1 && (
            <label className="field" style={{ minWidth: 140 }}>Tax year
              <select value={shownYear ?? ""} onChange={(e) => setYear(e.target.value)}>
                {years.map((y) => <option key={y} value={y}>{showTaxYear(y)}</option>)}
              </select>
            </label>
          )}
          {me.is_payroll && <Link to="/payslips/upload" className="btn">Upload payslips</Link>}
        </div>
      </div>
      {error && <p className="note bad" role="alert">{error}</p>}

      <section className="card" aria-labelledby="slips-title">
        <h2 id="slips-title">My payslips{shownYear ? ` · ${showTaxYear(shownYear)}` : ""}</h2>
        {slips === null ? <p className="muted">Loading…</p> : shown.length === 0 ? (
          <p className="muted">No payslips yet. They appear here when payroll sends them.</p>
        ) : (
          <div className="table-box">
            <table className="t">
              <thead><tr><th scope="col">Month</th><th scope="col" className="hide-sm">Added</th><th scope="col">Payslip</th></tr></thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.id}>
                    <th scope="row">
                      {showMonth(s.pay_month)} {!s.first_opened_at && <span className="badge-new">New</span>}
                      <span className="show-sm small muted" style={{ fontWeight: 400 }}>Added {day(s.sent_at)}</span>
                    </th>
                    <td className="hide-sm">{day(s.sent_at)}</td>
                    <td>
                      <div className="decide">
                        <button type="button" className="btn" onClick={() => void open("payslip", s.id, "view")}>View</button>
                        <button type="button" className="btn link" onClick={() => void open("payslip", s.id, "download")}>Download PDF</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="row">
        <section className="card wide" aria-labelledby="forms-title">
          <h2 id="forms-title">Year-end forms</h2>
          {forms.length === 0 ? <p className="muted">No P60s yet. Each year's P60 appears here by the end of May.</p> : (
            <div className="list">
              {forms.map((f) => (
                <div className="list-row" key={f.id}>
                  <span>
                    <strong style={{ fontWeight: 600 }}>{f.form} · {showTaxYear(f.tax_year)}</strong> {!f.first_opened_at && <span className="badge-new">New</span>}
                    <span className="small muted" style={{ display: "block" }}>Added {day(f.sent_at)}</span>
                  </span>
                  <span className="decide">
                    <button type="button" className="btn" onClick={() => void open("p60", f.id, "view")}>View</button>
                    <button type="button" className="btn link" onClick={() => void open("p60", f.id, "download")}>Download</button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="card narrow" aria-labelledby="private-title">
          <h2 id="private-title">Private to you</h2>
          <p className="small muted">Only you and payroll can see your payslips. Every view and download is logged.</p>
          {!question ? (
            <button type="button" className="btn" style={{ alignSelf: "flex-start" }} onClick={() => setQuestion(true)}>Question about a payslip?</button>
          ) : (
            <p className="note info">Speak to payroll directly. They can see the same payslip as you.</p>
          )}
        </section>
      </div>
    </main>
  );
}
