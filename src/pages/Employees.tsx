import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { callFunction, plainError, supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useSettings, yearStartOf } from "../lib/settings";
import { leaveYearOf, todayISO } from "../lib/dates";
import { formatDays, legalMinimum, partYearAllowance } from "../lib/leave";

type Employee = {
  id: string; auth_user_id: string | null; first_name: string; last_name: string; email: string | null;
  job_title: string | null; employee_number: string | null; start_date: string | null; end_date: string | null;
  days_per_week: number; is_manager: boolean; is_payroll: boolean; is_admin: boolean;
  password_set_at: string | null; archived_at: string | null;
};
type Access = "staff" | "manager" | "manager_payroll" | "payroll";

type Form = {
  first: string; last: string; email: string; dob: string; address1: string; address2: string; town: string; postcode: string;
  job: string; no: string; start: string; end: string; access: Access; admin: boolean; days: string; leave: string; sendLink: boolean;
};

const EMPTY: Form = {
  first: "", last: "", email: "", dob: "", address1: "", address2: "", town: "", postcode: "",
  job: "", no: "", start: "", end: "", access: "staff", admin: false, days: "5", leave: "", sendLink: true,
};
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function accessOf(e: Employee): Access {
  if (e.is_manager && e.is_payroll) return "manager_payroll";
  if (e.is_manager) return "manager";
  if (e.is_payroll) return "payroll";
  return "staff";
}

function isHalfSteps(n: number) {
  return Number.isFinite(n) && Math.abs(n * 2 - Math.round(n * 2)) < 1e-9;
}

export function Employees() {
  const { me } = useSession();
  const { settings, loaded } = useSettings();
  const thisYear = leaveYearOf(todayISO(), yearStartOf(settings));
  const [year, setYear] = useState(thisYear);
  useEffect(() => setYear(thisYear), [thisYear]);

  const [people, setPeople] = useState<Employee[]>([]);
  const [allowances, setAllowances] = useState<Record<string, number>>({});
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Employee | "new" | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [confirmArchive, setConfirmArchive] = useState(false);
  // The part-year hint shows only after the allowance is typed, until used.
  const [leaveTouched, setLeaveTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [banner, setBanner] = useState<{ text: string; undo?: () => void } | null>(null);
  const panelRef = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    const [{ data: emps }, { data: allow }] = await Promise.all([
      supabase.from("employees").select("id, auth_user_id, first_name, last_name, email, job_title, employee_number, start_date, end_date, days_per_week, is_manager, is_payroll, is_admin, password_set_at, archived_at").order("first_name"),
      supabase.from("allowances").select("employee_id, allowance_days").eq("year", year),
    ]);
    setPeople(((emps as Employee[]) ?? []).map((e) => ({ ...e, days_per_week: Number(e.days_per_week) })));
    setAllowances(Object.fromEntries(((allow as { employee_id: string; allowance_days: number }[]) ?? []).map((a) => [a.employee_id, Number(a.allowance_days)])));
  }, [year]);
  useEffect(() => void load(), [load]);

  const active = people.filter((p) => !p.archived_at);
  const archived = people.filter((p) => p.archived_at);
  const shown = (tab === "active" ? active : archived).filter((p) => {
    const q = search.trim().toLowerCase();
    return !q || `${p.first_name} ${p.last_name} ${p.email ?? ""}`.toLowerCase().includes(q);
  });

  async function openEdit(e: Employee) {
    setError("");
    setConfirmArchive(false);
    setLeaveTouched(false);
    setSelected(e);
    const { data: priv } = await supabase.from("employee_private").select("*").eq("employee_id", e.id).maybeSingle();
    setForm({
      first: e.first_name, last: e.last_name, email: e.email ?? "", dob: priv?.date_of_birth ?? "",
      address1: priv?.address_line1 ?? "", address2: priv?.address_line2 ?? "", town: priv?.town ?? "", postcode: priv?.postcode ?? "",
      job: e.job_title ?? "", no: e.employee_number ?? "", start: e.start_date ?? "", end: e.end_date ?? "",
      access: accessOf(e), admin: e.is_admin, days: String(e.days_per_week),
      leave: allowances[e.id] !== undefined ? String(allowances[e.id]) : "", sendLink: false,
    });
    requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function openNew() {
    setError("");
    setConfirmArchive(false);
    setLeaveTouched(false);
    setSelected("new");
    setForm(EMPTY);
    requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  // When the allowance year changes, show that year's figure for the open person.
  useEffect(() => {
    if (selected && selected !== "new") {
      setForm((f) => ({ ...f, leave: allowances[selected.id] !== undefined ? String(allowances[selected.id]) : "" }));
    }
  }, [allowances, selected]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  const daysNum = Number(form.days);
  const leaveNum = Number(form.leave);
  const share = useMemo(() => {
    if (!leaveTouched || !form.leave || !isHalfSteps(leaveNum) || !loaded) return null;
    const p = partYearAllowance(leaveNum, year, yearStartOf(settings), form.start || null, form.end || null);
    return p === leaveNum ? null : p;
  }, [leaveTouched, form.leave, form.start, form.end, leaveNum, year, settings, loaded]);
  const minimum = Number.isFinite(daysNum) && daysNum > 0 ? legalMinimum(daysNum) : 28;
  const partYearMinimum = loaded ? partYearAllowance(minimum, year, yearStartOf(settings), form.start || null, form.end || null) : minimum;
  const leaveLow = form.leave !== "" && Number.isFinite(leaveNum) && leaveNum < partYearMinimum;

  function validate(): string {
    if (!form.first.trim()) return "Add their first name.";
    if (form.email.trim() && !EMAIL.test(form.email.trim())) return "Enter a full email address, or leave it empty.";
    if (!Number.isFinite(daysNum) || daysNum <= 0 || daysNum > 7 || !isHalfSteps(daysNum)) return "Days worked a week should be a number from 0.5 to 7, in half days.";
    if (form.leave !== "" && (!Number.isFinite(leaveNum) || leaveNum < 0 || !isHalfSteps(leaveNum))) return "Annual leave should be in whole or half days.";
    if (form.start && form.end && form.end < form.start) return "The last day can't be before the start date.";
    if (selected === "new" && form.sendLink && !form.email.trim()) return "Add an email address to send a set-up link, or untick the box.";
    return "";
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    setBusy(true);
    try {
      const row = {
        first_name: form.first.trim(), last_name: form.last.trim(), job_title: form.job.trim() || null,
        employee_number: form.no.trim() || null, start_date: form.start || null, end_date: form.end || null,
        days_per_week: daysNum, is_manager: form.access === "manager" || form.access === "manager_payroll",
        is_payroll: form.access === "manager_payroll" || form.access === "payroll", is_admin: form.admin,
      };
      const email = form.email.trim() || null;
      let id: string;
      if (selected === "new") {
        const { data, error: err } = await supabase.from("employees").insert({ ...row, email }).select("id").single();
        if (err) throw err;
        id = data.id;
      } else if (selected) {
        id = selected.id;
        const emailChanged = (email ?? "").toLowerCase() !== (selected.email ?? "").toLowerCase();
        if (emailChanged && selected.auth_user_id) {
          if (!email) throw new Error("Someone who can sign in needs an email address.");
          await callFunction("admin-users", { action: "change_email", employee_id: id, email });
        }
        const update = emailChanged && !selected.auth_user_id ? { ...row, email } : row;
        const { error: err } = await supabase.from("employees").update(update).eq("id", id);
        if (err) throw err;
      } else return;

      const priv = {
        employee_id: id, address_line1: form.address1.trim() || null, address_line2: form.address2.trim() || null,
        town: form.town.trim() || null, postcode: form.postcode.trim().toUpperCase() || null, date_of_birth: form.dob || null,
      };
      const { error: privErr } = await supabase.from("employee_private").upsert(priv, { onConflict: "employee_id" });
      if (privErr) throw privErr;
      if (form.leave !== "") {
        const { error: aErr } = await supabase.from("allowances")
          .upsert({ employee_id: id, year, allowance_days: leaveNum }, { onConflict: "employee_id,year" });
        if (aErr) throw aErr;
      }

      let note = selected === "new" ? `${form.first.trim()} added.` : "Changes saved.";
      if (selected === "new" && form.sendLink && email) {
        try {
          await callFunction("admin-users", { action: "send_link", employee_id: id });
          note = `${form.first.trim()} added. A set-up link is on its way to ${email}.`;
        } catch (err) {
          note = `${form.first.trim()} added, but the email didn't send: ${(err as Error).message}`;
        }
      }
      await load();
      setBanner({ text: note });
      if (selected === "new") setSelected(null);
      else {
        const { data } = await supabase.from("employees").select("*").eq("id", id).single();
        if (data) setSelected({ ...(data as Employee), days_per_week: Number(data.days_per_week) });
      }
    } catch (err) {
      const msg = err instanceof Error && !("code" in err) ? err.message : plainError(err as { message?: string; code?: string });
      setError(msg || "That didn't work. Try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  async function sendLink(e: Employee) {
    setBusy(true);
    setError("");
    try {
      const r = await callFunction<{ sent: "setup" | "reset" }>("admin-users", { action: "send_link", employee_id: e.id });
      setBanner({ text: `${r.sent === "reset" ? "Reset" : "Set-up"} link sent to ${e.email}.` });
      await load();
      const { data } = await supabase.from("employees").select("*").eq("id", e.id).single();
      if (data) setSelected({ ...(data as Employee), days_per_week: Number(data.days_per_week) });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function restore(e: Employee) {
    setBusy(true);
    try {
      await callFunction("admin-users", { action: "restore", employee_id: e.id });
      setBanner({ text: `${e.first_name} can sign in again.` });
      await load();
    } catch (err) {
      setBanner({ text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function archive(e: Employee) {
    setBusy(true);
    setError("");
    try {
      await callFunction("admin-users", { action: "archive", employee_id: e.id });
      setSelected(null);
      setConfirmArchive(false);
      await load();
      setBanner({ text: `${e.first_name} archived and signed out.`, undo: () => void restore(e) });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const editing = selected && selected !== "new" ? selected : null;
  const pwState = !editing ? "" : !editing.email ? "No email address, so they can't sign in."
    : !editing.auth_user_id ? "Not set up yet."
    : !editing.password_set_at ? "Set-up link sent, not used yet."
    : "Set up.";

  return (
    <main className="page">
      <div className="page-head">
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h1>Employees</h1>
          <div className="seg" role="group" aria-label="Show">
            <button type="button" aria-pressed={tab === "active"} onClick={() => setTab("active")}>Active · {active.length}</button>
            <button type="button" aria-pressed={tab === "archived"} onClick={() => setTab("archived")}>Archived · {archived.length}</button>
          </div>
        </div>
        <button type="button" className="btn primary" onClick={openNew}>Add employee</button>
      </div>

      {banner && (
        <div className="note ok" role="status" style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <span>{banner.text}</span>
          <span style={{ display: "flex", gap: 8 }}>
            {banner.undo && <button type="button" className="btn" onClick={() => { banner.undo?.(); setBanner(null); }}>Undo</button>}
            <button type="button" className="btn link" onClick={() => setBanner(null)} aria-label="Close message">Close</button>
          </span>
        </div>
      )}

      <div className="row" style={{ alignItems: "flex-start" }}>
        <section className="card" style={{ flex: "1 1 460px" }}>
          <div className="card-head">
            <label className="field" style={{ flex: "1 1 220px" }}>
              <span className="sr-only">Search employees</span>
              <input type="search" placeholder="Search by name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <label className="field" style={{ flex: "0 0 auto" }}>
              <span className="sr-only">Allowance year</span>
              <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Allowance year">
                {[thisYear - 1, thisYear, thisYear + 1].map((y) => <option key={y} value={y}>Leave {y}</option>)}
              </select>
            </label>
          </div>
          <div className="table-box">
            <table className="t">
              <thead><tr><th scope="col">Name</th><th scope="col" className="hide-sm">Email</th><th scope="col" className="num">Days {year}</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.id}>
                    <th scope="row">
                      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                        <span>{p.first_name} {p.last_name}</span>
                        {p.job_title && <span className="small muted" style={{ fontWeight: 400 }}>{p.job_title}</span>}
                        {p.email && <span className="small muted show-sm" style={{ fontWeight: 400, wordBreak: "break-all" }}>{p.email}</span>}
                      </div>
                    </th>
                    <td className="hide-sm" style={{ wordBreak: "break-all" }}>{p.email ?? <span className="muted">None</span>}</td>
                    <td className="num">{allowances[p.id] !== undefined ? formatDays(allowances[p.id]) : <span className="muted">Not set</span>}</td>
                    <td style={{ textAlign: "right" }}>
                      {tab === "active"
                        ? <button type="button" className="btn" onClick={() => void openEdit(p)}>Edit</button>
                        : <button type="button" className="btn" disabled={busy} onClick={() => void restore(p)}>Bring back</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown.length === 0 && <p className="muted">{tab === "archived" ? "No archived employees." : search ? "Nobody matches that search." : "No employees yet. Use Add employee."}</p>}
          <p className="small muted">Archived people can't sign in. Their leave history, payslips and documents are kept.</p>
        </section>

        <section className="card" style={{ flex: "1 1 460px" }} ref={panelRef} aria-labelledby="panel-title">
          {!selected ? (
            <p className="muted" id="panel-title">Choose someone to edit, or use Add employee.</p>
          ) : (
            <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 20 }} noValidate>
              <h2 id="panel-title" style={{ fontSize: 20 }}>{selected === "new" ? "Add employee" : `${selected.first_name} ${selected.last_name}`}</h2>

              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div className="card-head"><h3>Personal details</h3><span className="small muted">Address and date of birth: admins only</span></div>
                <div className="fields">
                  <label className="field">First name<input value={form.first} onChange={(e) => set("first", e.target.value)} autoComplete="off" /></label>
                  <label className="field">Last name<input value={form.last} onChange={(e) => set("last", e.target.value)} autoComplete="off" /></label>
                </div>
                <div className="fields">
                  <label className="field">Email<input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} placeholder="name@example.com" autoComplete="off" /></label>
                  <label className="field">Date of birth<input type="date" value={form.dob} onChange={(e) => set("dob", e.target.value)} /></label>
                </div>
                <label className="field">Address<input value={form.address1} onChange={(e) => set("address1", e.target.value)} placeholder="House number and street" autoComplete="off" /></label>
                <label className="field"><span>Address line 2 <span className="hint">(optional)</span></span><input value={form.address2} onChange={(e) => set("address2", e.target.value)} autoComplete="off" /></label>
                <div className="fields">
                  <label className="field">Town or city<input value={form.town} onChange={(e) => set("town", e.target.value)} autoComplete="off" /></label>
                  <label className="field">Postcode<input value={form.postcode} onChange={(e) => set("postcode", e.target.value)} placeholder="BT00 0XX" autoComplete="off" /></label>
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <h3>Work and annual leave</h3>
                <div className="fields">
                  <label className="field">Job title<input value={form.job} onChange={(e) => set("job", e.target.value)} placeholder="e.g. Picker packer" /></label>
                  <label className="field">Employee no.<input value={form.no} onChange={(e) => set("no", e.target.value)} placeholder="For payslips" /></label>
                </div>
                <div className="fields">
                  <label className="field">Start date<input type="date" value={form.start} onChange={(e) => set("start", e.target.value)} /></label>
                  <label className="field"><span>Last day <span className="hint">(only if leaving)</span></span><input type="date" value={form.end} onChange={(e) => set("end", e.target.value)} /></label>
                </div>
                <div className="fields">
                  <label className="field">Portal access
                    <select value={form.access} onChange={(e) => set("access", e.target.value as Access)}>
                      <option value="staff">Staff</option>
                      <option value="manager">Manager</option>
                      <option value="manager_payroll">Manager and payroll</option>
                      {form.access === "payroll" && <option value="payroll">Payroll</option>}
                    </select>
                  </label>
                  <label className="check" style={{ flex: "1 1 200px", alignSelf: "flex-end" }}>
                    <input type="checkbox" checked={form.admin} disabled={editing?.id === me?.id}
                      onChange={(e) => set("admin", e.target.checked)} />
                    Admin (Employees and Settings)
                  </label>
                </div>
                <div className="fields">
                  <label className="field">Days worked a week<input inputMode="decimal" value={form.days} onChange={(e) => set("days", e.target.value)} placeholder="5" /></label>
                  <label className="field">Annual leave {year} (days)<input inputMode="decimal" value={form.leave} onChange={(e) => { set("leave", e.target.value); setLeaveTouched(true); }} placeholder="e.g. 28" /></label>
                </div>
                {share !== null && (
                  <p className="note info" style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                    <span>Part of the year only: their share of {formatDays(leaveNum)} days is {formatDays(share)}.</span>
                    <button type="button" className="btn" onClick={() => { set("leave", String(share)); setLeaveTouched(false); }}>Use {formatDays(share)}</button>
                  </p>
                )}
                {leaveLow ? (
                  <p className="note bad">Below the legal minimum: {formatDays(partYearMinimum)} days for someone working {formatDays(daysNum || 5)} days a week{partYearMinimum < minimum ? " for this part of the year" : ""}, bank holidays included.</p>
                ) : (
                  <p className="small muted">Includes the days the business is closed. The legal minimum is 5.6 weeks: 28 days for 5 days a week.</p>
                )}
              </div>

              {error && <p className="note bad" role="alert">{error}</p>}

              {selected === "new" ? (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <label className="check"><input type="checkbox" checked={form.sendLink} onChange={(e) => set("sendLink", e.target.checked)} />Email them a link to set their password</label>
                  <span style={{ display: "flex", gap: 8 }}>
                    <button type="button" className="btn" onClick={() => setSelected(null)}>Cancel</button>
                    <button type="submit" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Add employee"}</button>
                  </span>
                </div>
              ) : editing && (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "12px 14px", border: "1px solid var(--line-2)", borderRadius: 10 }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}><strong>Password</strong><span className="small muted">{pwState}</span></div>
                    {editing.email && (
                      <button type="button" className="btn" disabled={busy} onClick={() => void sendLink(editing)}>
                        {editing.password_set_at ? "Send reset link" : "Send set-up link"}
                      </button>
                    )}
                  </div>
                  {!confirmArchive ? (
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                      {editing.id !== me?.id
                        ? <button type="button" className="btn" onClick={() => setConfirmArchive(true)}>Archive</button>
                        : <span />}
                      <button type="submit" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
                    </div>
                  ) : (
                    <div className="note bad" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      <strong>Archive {editing.first_name}?</strong>
                      <span>{editing.first_name} won't be able to sign in, and is signed out now. Leave history, payslips and documents are kept, and you can bring them back from Archived.</span>
                      <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button type="button" className="btn danger" disabled={busy} onClick={() => void archive(editing)}>Archive {editing.first_name}</button>
                        <button type="button" className="btn" onClick={() => setConfirmArchive(false)}>Cancel</button>
                      </span>
                    </div>
                  )}
                </>
              )}
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
