import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { callFunction, plainError, supabase } from "../lib/supabase";
import { usePublicHolidays, useSettings, yearStartOf, type PortalSettings } from "../lib/settings";
import { formatRange, formatWeekdayDayMonth, leaveYearOf, leaveYearRange, todayISO } from "../lib/dates";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

type BusyWeek = { id: string; start_date: string; end_date: string; label: string };

export function Settings() {
  const { settings, loaded, reload } = useSettings();
  const [draft, setDraft] = useState<PortalSettings>(settings);
  useEffect(() => setDraft(settings), [settings]);

  const thisYear = leaveYearOf(todayISO(), yearStartOf(settings));
  const [year, setYear] = useState(thisYear);
  useEffect(() => setYear(thisYear), [thisYear]);
  const range = leaveYearRange(year, yearStartOf(settings));
  const holidays = usePublicHolidays(range.start, range.end);

  const [msg, setMsg] = useState<{ where: string; text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState("");
  const [weeks, setWeeks] = useState<BusyWeek[]>([]);
  const [newWeek, setNewWeek] = useState({ start: "", end: "", label: "" });

  async function loadWeeks() {
    const { data } = await supabase.from("busy_weeks").select("*").gte("end_date", todayISO()).order("start_date");
    setWeeks((data as BusyWeek[]) ?? []);
  }
  useEffect(() => void loadWeeks(), []);

  const set = <K extends keyof PortalSettings>(k: K, v: PortalSettings[K]) => setDraft((d) => ({ ...d, [k]: v }));

  async function saveSettings(where: string) {
    setMsg(null);
    if (!Number.isFinite(draft.carry_over_limit) || draft.carry_over_limit < 0 || Math.round(draft.carry_over_limit * 2) !== draft.carry_over_limit * 2) {
      setMsg({ where, text: "Carry-over should be in whole or half days.", ok: false });
      return;
    }
    if (!Number.isInteger(draft.min_cover) || draft.min_cover < 0) {
      setMsg({ where, text: "The minimum in should be a whole number of people.", ok: false });
      return;
    }
    setBusy(where);
    const { id: _id, updated_at: _u, ...rest } = draft as PortalSettings & { id?: number; updated_at?: string };
    const { error } = await supabase.from("settings").update(rest).eq("id", 1);
    setBusy("");
    if (error) setMsg({ where, text: plainError(error), ok: false });
    else {
      setMsg({ where, text: "Saved.", ok: true });
      await reload();
    }
  }

  async function toggle(id: string, closed: boolean) {
    holidays.setDays((ds) => ds.map((d) => (d.id === id ? { ...d, is_closed: closed } : d)));
    const { error } = await supabase.from("public_holidays").update({ is_closed: closed }).eq("id", id);
    if (error) {
      setMsg({ where: "bank", text: plainError(error), ok: false });
      await holidays.reload();
    }
  }

  async function loadFromGovUk() {
    setMsg(null);
    setBusy("bank");
    try {
      const r = await callFunction<{ added: number }>("bank-holidays", {});
      setMsg({ where: "bank", text: r.added ? `${r.added} bank holidays added from GOV.UK. Check the Closed/Open switches.` : "Already up to date with GOV.UK.", ok: true });
      await holidays.reload();
    } catch (e) {
      setMsg({ where: "bank", text: (e as Error).message, ok: false });
    } finally {
      setBusy("");
    }
  }

  async function addWeek() {
    setMsg(null);
    if (!newWeek.start || !newWeek.end || !newWeek.label.trim()) {
      setMsg({ where: "cover", text: "Add the first day, last day and a name for the busy week.", ok: false });
      return;
    }
    if (newWeek.end < newWeek.start) {
      setMsg({ where: "cover", text: "The last day can't be before the first day.", ok: false });
      return;
    }
    const { error } = await supabase.from("busy_weeks").insert({ start_date: newWeek.start, end_date: newWeek.end, label: newWeek.label.trim() });
    if (error) setMsg({ where: "cover", text: plainError(error), ok: false });
    else {
      setNewWeek({ start: "", end: "", label: "" });
      await loadWeeks();
    }
  }

  async function removeWeek(id: string) {
    const { error } = await supabase.from("busy_weeks").delete().eq("id", id);
    if (error) setMsg({ where: "cover", text: plainError(error), ok: false });
    await loadWeeks();
  }

  const Msg = ({ where }: { where: string }) =>
    msg?.where === where ? <p className={`note ${msg.ok ? "ok" : "bad"}`} role="status">{msg.text}</p> : null;

  const closedCount = holidays.days.filter((d) => d.is_closed).length;
  const openCount = holidays.days.length - closedCount;
  const daysInMonth = (m: number) => new Date(Date.UTC(2027, m, 0)).getUTCDate();

  if (!loaded) return <p className="loading">Loading…</p>;

  return (
    <main className="page">
      <h1>Settings</h1>
      <nav aria-label="Settings sections" className="seg" style={{ alignSelf: "flex-start" }}>
        <a className="btn link" href="#leave-year">Leave year</a>
        <a className="btn link" href="#bank">Bank holidays</a>
        <a className="btn link" href="#types">Leave types</a>
        <a className="btn link" href="#cover">Cover rules</a>
        <a className="btn link" href="#access">Who can see what</a>
      </nav>

      <section className="card" id="leave-year">
        <div className="card-head">
          <h2>Leave year and carry-over</h2>
          <Link to="/employees" style={{ fontSize: 14, fontWeight: 500 }}>Employees and their annual leave</Link>
        </div>
        <div className="fields">
          <label className="field">Leave year starts
            <select value={`${draft.leave_year_start_month}-${draft.leave_year_start_day}`}
              onChange={(e) => { const [m, d] = e.target.value.split("-").map(Number); setDraft((x) => ({ ...x, leave_year_start_month: m, leave_year_start_day: d })); }}>
              <option value="1-1">1 January</option>
              <option value="4-1">1 April</option>
            </select>
          </label>
          <label className="field">Carry over up to (days)
            <input inputMode="decimal" value={String(draft.carry_over_limit)} onChange={(e) => set("carry_over_limit", Number(e.target.value))} />
          </label>
          <div className="field">Carried days must be used by
            <div style={{ display: "flex", gap: 8 }}>
              <select aria-label="Day" value={draft.carry_over_use_by_day} onChange={(e) => set("carry_over_use_by_day", Number(e.target.value))}>
                {Array.from({ length: daysInMonth(draft.carry_over_use_by_month) }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
              <select aria-label="Month" value={draft.carry_over_use_by_month}
                onChange={(e) => { const m = Number(e.target.value); setDraft((x) => ({ ...x, carry_over_use_by_month: m, carry_over_use_by_day: Math.min(x.carry_over_use_by_day, daysInMonth(m)) })); }}>
                {MONTHS.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
              </select>
            </div>
          </div>
        </div>
        <p className="small muted">Each person's annual leave is set on the Employees page. Someone starting part-way through the year gets a share worked out from their start date.</p>
        <Msg where="year" />
        <div><button type="button" className="btn primary" disabled={busy === "year"} onClick={() => void saveSettings("year")}>Save</button></div>
      </section>

      <section className="card" id="bank">
        <div className="card-head" style={{ alignItems: "flex-start" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <h2>Bank holidays · Northern Ireland {year}</h2>
            <span className="small muted">Loaded from GOV.UK. Switch on the days the business closes; those come off everyone's allowance. Open days are normal working days staff can book.</span>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <label className="field" style={{ flex: "0 0 auto" }}>
              <span className="sr-only">Year</span>
              <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year">
                {[thisYear - 1, thisYear, thisYear + 1].map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </label>
            <button type="button" className="btn" disabled={busy === "bank"} onClick={() => void loadFromGovUk()}>
              {busy === "bank" ? "Loading…" : "Load from GOV.UK"}
            </button>
          </div>
        </div>
        <Msg where="bank" />
        {holidays.days.length === 0 ? (
          <p className="muted">No bank holidays for {year} yet. Use Load from GOV.UK.</p>
        ) : (
          <>
            <p className="small muted">{closedCount} closed · {openCount} open</p>
            <div className="table-box">
              <table className="t">
                <thead><tr><th scope="col">Bank holiday</th><th scope="col" className="hide-sm">Date</th><th scope="col">Business closed</th></tr></thead>
                <tbody>
                  {holidays.days.map((d) => (
                    <tr key={d.id}>
                      <th scope="row">{d.name}<span className="small muted show-sm" style={{ fontWeight: 400 }}>{formatWeekdayDayMonth(d.day)}</span></th>
                      <td className="hide-sm" style={{ whiteSpace: "nowrap" }}>{formatWeekdayDayMonth(d.day)}</td>
                      <td>
                        <button type="button" role="switch" className="switch" aria-checked={d.is_closed}
                          aria-label={`${d.name}: ${d.is_closed ? "closed" : "open"}`} onClick={() => void toggle(d.id, !d.is_closed)}>
                          <span className="track" aria-hidden="true" />{d.is_closed ? "Closed" : "Open"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="card" id="types">
        <div className="card-head"><h2>Leave types</h2><span className="small muted">Staff can request these two</span></div>
        <div className="table-box">
          <table className="t">
            <thead><tr><th scope="col">Type</th><th scope="col">Uses allowance</th><th scope="col">Needs approval</th><th scope="col" className="hide-sm">Who sees it</th></tr></thead>
            <tbody>
              <tr><th scope="row">Holiday</th><td>Yes</td><td>Yes</td><td className="hide-sm">Everyone</td></tr>
              <tr><th scope="row">Unpaid</th><td>No</td><td>Yes</td><td className="hide-sm">Everyone</td></tr>
            </tbody>
          </table>
        </div>
        <p className="small muted">Sickness isn't something staff request. Managers record it, and only managers see it.</p>
      </section>

      <section className="card" id="cover">
        <h2>Cover rules</h2>
        <div className="fields">
          <label className="field">Minimum in on a working day (people)
            <input inputMode="numeric" value={String(draft.min_cover)} onChange={(e) => set("min_cover", Number(e.target.value))} />
          </label>
          <label className="field">When a request breaks it
            <select value={draft.cover_rule} onChange={(e) => set("cover_rule", e.target.value as "warn" | "stop")}>
              <option value="warn">Warn the manager</option>
              <option value="stop">Stop the request</option>
            </select>
          </label>
        </div>
        <Msg where="cover-save" />
        <div><button type="button" className="btn primary" disabled={busy === "cover-save"} onClick={() => void saveSettings("cover-save")}>Save</button></div>

        <div style={{ borderTop: "1px solid var(--line-2)", paddingTop: 16, display: "flex", flexDirection: "column", gap: 12 }}>
          <h3>Busy weeks</h3>
          <p className="small muted">Requests in these weeks are treated like a cover problem: the manager is warned, or the request is stopped.</p>
          {weeks.length > 0 && (
            <div className="list">
              {weeks.map((w) => (
                <div className="list-row" key={w.id}>
                  <span><strong style={{ fontWeight: 600 }}>{w.label}</strong> · {formatRange(w.start_date, w.end_date)}</span>
                  <button type="button" className="btn" onClick={() => void removeWeek(w.id)}>Remove</button>
                </div>
              ))}
            </div>
          )}
          <div className="fields" style={{ alignItems: "flex-end" }}>
            <label className="field">Name<input value={newWeek.label} placeholder="e.g. Black Friday week" onChange={(e) => setNewWeek((w) => ({ ...w, label: e.target.value }))} /></label>
            <label className="field">First day<input type="date" value={newWeek.start} onChange={(e) => setNewWeek((w) => ({ ...w, start: e.target.value }))} /></label>
            <label className="field">Last day<input type="date" value={newWeek.end} onChange={(e) => setNewWeek((w) => ({ ...w, end: e.target.value }))} /></label>
            <button type="button" className="btn" onClick={() => void addWeek()}>Add busy week</button>
          </div>
          <Msg where="cover" />
        </div>
      </section>

      <section className="card" id="access">
        <h2>Who can see what</h2>
        <div className="list">
          <div className="list-row"><strong>Staff</strong><span className="muted">Own leave, payslips and documents; team calendar without sickness</span></div>
          <div className="list-row"><strong>Manager</strong><span className="muted">Approves leave; sees sickness and staff documents; not payslips</span></div>
          <div className="list-row"><strong>Payroll</strong><span className="muted">Uploads and pulls back payslips and P60s</span></div>
          <div className="list-row"><strong>Admin</strong><span className="muted">Employees (including addresses and dates of birth) and Settings</span></div>
        </div>
        <p className="small muted">Set each person's access on the Employees page.</p>
      </section>
    </main>
  );
}
