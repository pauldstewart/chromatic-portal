import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase, plainError } from "../lib/supabase";
import { useSession } from "../lib/session";
import { usePublicHolidays, useSettings, yearStartOf } from "../lib/settings";
import { eachDay, formatShort, isoWeekday, leaveYearOf, leaveYearRange, todayISO, type ISODate } from "../lib/dates";
import { formatDays } from "../lib/leave";
import {
  csvCell, download, employedOn, entryAmount, fetchCalendar, fetchTeamBalances, formatMonth, inCount, isWorkingDay,
  monthRange, partLabel, shiftMonth, shortNames, usePeople, type CalendarEntry, type Person, type TeamBalance,
} from "../lib/leaveData";
import { LeaveTabs } from "../components/LeaveTabs";

type Busy = { label: string; start_date: string; end_date: string };
type Sick = { id: string; employee_id: string; day: string; part: "full" | "half"; note: string | null };

const WEEKDAY_LETTER = ["", "M", "T", "W", "T", "F", "S", "S"];

export function Leave({ view }: { view: "team" | "year" }) {
  const { me } = useSession();
  const { settings, loaded } = useSettings();
  const [params, setParams] = useSearchParams();
  const today = todayISO();
  const ys = yearStartOf(settings);

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Leave</h1>
        </div>
        <Link to="/leave/request" className="btn primary">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          Request leave
        </Link>
      </div>
      <LeaveTabs />
      {!loaded || !me ? <p className="muted">Loading…</p> : view === "team" ? (
        <TeamMonth
          month={/^\d{4}-\d{2}$/.test(params.get("month") ?? "") ? params.get("month")! : today.slice(0, 7)}
          setMonth={(m) => setParams({ month: m }, { replace: true })}
          minCover={settings.min_cover}
          ysMonth={ys.month}
          ysDay={ys.day}
        />
      ) : (
        <YearView
          year={Number(params.get("year")) || leaveYearOf(today, ys)}
          setYear={(y) => setParams({ year: String(y) }, { replace: true })}
          range={(y) => leaveYearRange(y, ys)}
          minCover={settings.min_cover}
        />
      )}
    </main>
  );
}

/* ---------- Team month ---------- */

function TeamMonth({ month, setMonth, minCover, ysMonth, ysDay }: {
  month: string; setMonth: (m: string) => void; minCover: number; ysMonth: number; ysDay: number;
}) {
  const { me } = useSession();
  const isManager = !!me?.is_manager;
  const today = todayISO();
  const { from, to } = monthRange(month);
  const days = eachDay(from, to);
  const { people } = usePeople();
  const holidays = usePublicHolidays(from, to);
  const [entries, setEntries] = useState<CalendarEntry[]>([]);
  const [busy, setBusy] = useState<Busy[]>([]);
  const [balances, setBalances] = useState<TeamBalance[]>([]);
  const [sickInYear, setSickInYear] = useState<Map<string, number>>(new Map());
  const [sickThisMonth, setSickThisMonth] = useState<Sick[]>([]);
  const year = leaveYearOf(from, { month: ysMonth, day: ysDay });
  const { start: yrStart, end: yrEnd } = leaveYearRange(year, { month: ysMonth, day: ysDay });

  const load = useCallback(async () => {
    const [cal, bw, bal] = await Promise.all([
      fetchCalendar(from, to),
      supabase.from("busy_weeks").select("label, start_date, end_date").lte("start_date", to).gte("end_date", from).order("start_date"),
      fetchTeamBalances(year),
    ]);
    setEntries(cal);
    setBusy((bw.data as Busy[]) ?? []);
    setBalances(bal);
    if (isManager) {
      const { data } = await supabase.from("sick_days").select("id, employee_id, day, part, note").gte("day", yrStart).lte("day", yrEnd).order("day");
      const rows = (data as Sick[]) ?? [];
      const m = new Map<string, number>();
      for (const s of rows) m.set(s.employee_id, (m.get(s.employee_id) ?? 0) + (s.part === "half" ? 0.5 : 1));
      setSickInYear(m);
      setSickThisMonth(rows.filter((s) => s.day >= from && s.day <= to));
    }
  }, [from, to, year, isManager, yrStart, yrEnd]);
  useEffect(() => void load(), [load]);

  const closed = useMemo(() => new Map(holidays.days.filter((h) => h.is_closed).map((h) => [h.day, h.name])), [holidays.days]);
  const open = useMemo(() => new Map(holidays.days.filter((h) => !h.is_closed).map((h) => [h.day, h.name])), [holidays.days]);
  const closedSet = useMemo(() => new Set(closed.keys()), [closed]);
  const names = useMemo(() => shortNames(people), [people]);
  const balanceOf = useMemo(() => new Map(balances.map((b) => [b.employee_id, b])), [balances]);
  const shown = people.filter((p) => days.some((d) => employedOn(p, d)));
  const byCell = useMemo(() => {
    const m = new Map<string, CalendarEntry[]>();
    for (const e of entries) {
      const k = `${e.employee_id}|${e.day}`;
      m.set(k, [...(m.get(k) ?? []), e]);
    }
    return m;
  }, [entries]);
  const counts = useMemo(() => new Map(days.map((d) => [d, isWorkingDay(d, closedSet) ? inCount(d, shown, entries) : null])), [days, closedSet, shown, entries]);

  function exportCsv() {
    const head = ["Person", "Allowance", "Carried over", "Taken", "Booked", "Waiting", "Unpaid", "Left", "Sick days"];
    const rows = balances.map((b) => [
      `${b.first_name} ${b.last_name}`, b.allowance, b.carried_over, b.taken, b.booked, b.waiting, b.unpaid, b.days_left,
      sickInYear.get(b.employee_id) ?? 0,
    ]);
    download(`leave-balances-${year}.csv`, "text/csv;charset=utf-8", [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n");
  }

  return (
    <>
      <section className="card" aria-labelledby="month-title">
        <div className="card-head">
          <div className="month-nav">
            <button type="button" className="icon-btn" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
            <h2 id="month-title" className="display" style={{ fontSize: 22, minWidth: 170, textAlign: "center" }}>{formatMonth(month)}</h2>
            <button type="button" className="icon-btn" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">›</button>
            {month !== today.slice(0, 7) && <button type="button" className="btn link" onClick={() => setMonth(today.slice(0, 7))}>This month</button>}
          </div>
          <span className="muted small">Everyone · at least {minCover} in on a working day</span>
        </div>
        {busy.length > 0 && (
          <p className="note">Busy: {busy.map((b) => `${b.label} (${formatShort(b.start_date)} – ${formatShort(b.end_date)})`).join("; ")}</p>
        )}

        <div className="table-box hide-sm">
          <table className="cal">
            <caption className="sr-only">Who is off in {formatMonth(month)}</caption>
            <thead>
              <tr>
                <th scope="col" className="who">Person</th>
                {days.map((d) => (
                  <th scope="col" key={d} className={d === today ? "today" : isoWeekday(d) > 5 ? "wkend" : undefined} aria-label={formatShort(d)}>
                    <span>{WEEKDAY_LETTER[isoWeekday(d)]}</span>{Number(d.slice(8))}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => {
                const b = balanceOf.get(p.id);
                return (
                  <tr key={p.id}>
                    <th scope="row" className="who">
                      <strong>{names.get(p.id)}</strong>
                      {b && <span className="muted">{formatDays(b.days_left)} days left</span>}
                    </th>
                    {days.map((d) => <Cell key={d} p={p} d={d} items={byCell.get(`${p.id}|${d}`)} closed={closed.get(d)} open={open.get(d)} />)}
                  </tr>
                );
              })}
              <tr className="count-row">
                <th scope="row" className="who"><strong>In that day</strong></th>
                {days.map((d) => {
                  const n = counts.get(d);
                  return <td key={d} className={n != null && n < minCover ? "under" : undefined}>{n == null ? "" : formatDays(n)}</td>;
                })}
              </tr>
            </tbody>
          </table>
        </div>

        <DayList days={days} people={shown} names={names} byCell={byCell} closed={closed} counts={counts} minCover={minCover} today={today} />

        <Legend isManager={isManager} />
      </section>

      {isManager && <RecordSickness people={people} names={names} sick={sickThisMonth} onChange={load} />}

      {isManager && (
        <section className="card" aria-labelledby="balances-title">
          <div className="card-head">
            <h2 id="balances-title">Balances for {year} <span className="muted" style={{ fontWeight: 400 }}>· counted from the calendar</span></h2>
            <button type="button" className="btn" onClick={exportCsv} disabled={balances.length === 0}>Export to CSV</button>
          </div>
          <div className="table-box">
            <table className="t">
              <thead>
                <tr>
                  <th scope="col">Person</th>
                  <th scope="col" className="num hide-sm">Allowance</th>
                  <th scope="col" className="num hide-sm">Carried over</th>
                  <th scope="col" className="num">Taken</th>
                  <th scope="col" className="num">Booked</th>
                  <th scope="col" className="num">Left</th>
                  <th scope="col" className="num hide-sm">Sick days</th>
                </tr>
              </thead>
              <tbody>
                {balances.map((b) => (
                  <tr key={b.employee_id}>
                    <th scope="row">
                      {b.first_name} {b.last_name}
                      <span className="show-sm muted small" style={{ fontWeight: 400 }}>
                        {formatDays(b.allowance)} allowance{b.carried_over > 0 ? ` + ${formatDays(b.carried_over)} carried` : ""} · {formatDays(sickInYear.get(b.employee_id) ?? 0)} sick
                      </span>
                    </th>
                    <td className="num hide-sm">{formatDays(b.allowance)}</td>
                    <td className="num hide-sm">{formatDays(b.carried_over)}</td>
                    <td className="num">{formatDays(b.taken)}</td>
                    <td className="num">{formatDays(b.booked)}{b.waiting > 0 && <span className="muted"> ({formatDays(b.waiting)} waiting)</span>}</td>
                    <td className="num"><strong>{formatDays(b.days_left)}</strong></td>
                    <td className="num hide-sm">{formatDays(sickInYear.get(b.employee_id) ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted">Closure days (like 1 January) come off everyone's allowance automatically. Sick days are seen by managers only.</p>
        </section>
      )}
    </>
  );
}

function describeCell(items: CalendarEntry[]): { cls: string; text: string; style?: React.CSSProperties } {
  const sick = items.find((e) => e.kind === "sick");
  const leave = items.filter((e) => e.kind !== "sick");
  if (sick) {
    const half = sick.part === "half";
    return { cls: half ? "c-sick half" : "c-sick", text: half ? "Sick, half day" : "Sick" };
  }
  const total = Math.min(1, leave.reduce((s, e) => s + entryAmount(e), 0));
  const waiting = leave.some((e) => e.status === "waiting");
  const unpaid = leave.every((e) => e.kind === "unpaid");
  const part = total < 1 ? leave[0].part : "full";
  const kind = unpaid ? "Unpaid" : "Holiday";
  const text = `${kind}${part !== "full" ? `, ${partLabel(part)}` : ""}${waiting ? ", waiting for approval" : ""}`;
  const cls = [waiting ? "c-wait" : unpaid ? "c-unpaid" : "c-hol", part === "morning" ? "am" : part === "afternoon" ? "pm" : ""].join(" ");
  return { cls, text };
}

function Cell({ p, d, items, closed, open }: { p: Person; d: ISODate; items?: CalendarEntry[]; closed?: string; open?: string }) {
  if (!employedOn(p, d)) return <td className="out" />;
  if (isoWeekday(d) > 5) return <td className="wkend" />;
  if (closed) return <td className="closed" title={`Warehouse closed: ${closed}`}><span className="sr-only">Closed</span></td>;
  if (items && items.length) {
    const c = describeCell(items);
    return <td title={c.text}><span className={`blob ${c.cls}`}><span className="sr-only">{c.text}</span></span></td>;
  }
  if (open) return <td title={`${open}: open as normal`}><span className="bh">BH</span></td>;
  return <td />;
}

function DayList({ days, people, names, byCell, closed, counts, minCover, today }: {
  days: ISODate[]; people: Person[]; names: Map<string, string>; byCell: Map<string, CalendarEntry[]>;
  closed: Map<string, string>; counts: Map<string, number | null>; minCover: number; today: ISODate;
}) {
  const rows = days.filter((d) => isoWeekday(d) <= 5).map((d) => {
    const off = people.flatMap((p) => {
      const items = byCell.get(`${p.id}|${d}`);
      return items?.length ? [{ p, c: describeCell(items) }] : [];
    });
    return { d, off, closedName: closed.get(d), n: counts.get(d) };
  }).filter((r) => r.closedName || r.off.length > 0 || (r.n != null && r.n < minCover));

  return (
    <div className="show-sm">
      {rows.length === 0 ? <p className="muted">Everyone is in this month.</p> : (
        <ul className="day-list">
          {rows.map((r) => (
            <li key={r.d} className={r.d === today ? "is-today" : undefined}>
              <div className="day-list-head">
                <strong>{formatShort(r.d)}</strong>
                {r.closedName ? <span className="muted">Closed · {r.closedName}</span> : (
                  <span className={r.n != null && r.n < minCover ? "under-text" : "muted"}>{formatDays(r.n ?? 0)} in</span>
                )}
              </div>
              {r.off.map(({ p, c }) => (
                <div key={p.id} className="day-list-row">
                  <span className={`blob ${c.cls}`} aria-hidden="true" />
                  <span>{names.get(p.id)}</span>
                  <span className="muted">{c.text}</span>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Legend({ isManager }: { isManager: boolean }) {
  return (
    <div className="legend cal-legend">
      <span><span className="blob c-hol" />Holiday</span>
      <span><span className="blob c-hol pm" />Half day</span>
      <span><span className="blob c-wait" />Waiting for approval</span>
      {isManager && <span><span className="blob c-sick" />Sick (managers only)</span>}
      <span><span className="blob c-unpaid" />Unpaid</span>
      <span><span className="blob closed-swatch" />Warehouse closed</span>
      <span><span className="bh">BH</span>Bank holiday, open</span>
      <span><span className="blob under-swatch" />Under minimum</span>
    </div>
  );
}

/* ---------- Sickness (managers) ---------- */

function RecordSickness({ people, names, sick, onChange }: {
  people: Person[]; names: Map<string, string>; sick: Sick[]; onChange: () => void;
}) {
  const today = todayISO();
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState("");
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [half, setHalf] = useState(false);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const { me } = useSession();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!who) return setMsg({ kind: "bad", text: "Choose who was off sick." });
    if (!start || !end || end < start) return setMsg({ kind: "bad", text: "The last day must be on or after the first day." });
    if (eachDay(start, end).length > 62) return setMsg({ kind: "bad", text: "Record up to two months at a time." });
    setSaving(true);
    const { data: hol } = await supabase.from("public_holidays").select("day").eq("is_closed", true).gte("day", start).lte("day", end);
    const closedSet = new Set(((hol as { day: string }[]) ?? []).map((h) => h.day));
    const person = people.find((p) => p.id === who)!;
    const daysOff = eachDay(start, end).filter((d) => isWorkingDay(d, closedSet) && employedOn(person, d));
    if (daysOff.length === 0) {
      setSaving(false);
      return setMsg({ kind: "bad", text: "Those dates are all weekends or closure days, so there is nothing to record." });
    }
    const part = start === end && half ? "half" : "full";
    const { error } = await supabase.from("sick_days").upsert(
      daysOff.map((day) => ({ employee_id: who, day, part, note: note.trim() || null, recorded_by: me?.id })),
      { onConflict: "employee_id,day" },
    );
    setSaving(false);
    if (error) return setMsg({ kind: "bad", text: plainError(error) });
    setMsg({ kind: "ok", text: `Recorded ${daysOff.length === 1 ? (part === "half" ? "half a day" : "1 day") : `${daysOff.length} days`} off sick for ${names.get(who)}.` });
    setNote(""); setHalf(false);
    onChange();
  }

  async function remove(s: Sick) {
    if (!window.confirm(`Remove ${names.get(s.employee_id)}'s sick day on ${formatShort(s.day)}?`)) return;
    const { error } = await supabase.from("sick_days").delete().eq("id", s.id);
    if (error) setMsg({ kind: "bad", text: plainError(error) });
    onChange();
  }

  return (
    <section className="card" aria-labelledby="sick-title">
      <div className="card-head">
        <h2 id="sick-title">Sickness</h2>
        {!open && <button type="button" className="btn" onClick={() => setOpen(true)}>Record sickness</button>}
      </div>
      {open && (
        <form onSubmit={save} className="fields" noValidate>
          <label className="field">Person
            <select value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Choose…</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.first_name} {p.last_name}</option>)}
            </select>
          </label>
          <label className="field">First day
            <input type="date" value={start} onChange={(e) => { setStart(e.target.value); if (!end || end < e.target.value) setEnd(e.target.value); }} />
          </label>
          <label className="field">Last day
            <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
          </label>
          {start && start === end && (
            <label className="check" style={{ flex: "1 1 200px" }}>
              <input type="checkbox" checked={half} onChange={(e) => setHalf(e.target.checked)} /> Half day only
            </label>
          )}
          <label className="field" style={{ flex: "1 1 100%" }}>Note (optional, managers only)
            <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="e.g. fit note to follow" />
          </label>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="submit" className="btn primary" disabled={saving}>{saving ? "Saving…" : "Save sickness"}</button>
            <button type="button" className="btn" onClick={() => { setOpen(false); setMsg(null); }}>Close</button>
          </div>
        </form>
      )}
      {msg && <p className={`note ${msg.kind}`} role="status">{msg.text}</p>}
      {sick.length === 0 ? <p className="muted small">No sickness recorded this month.</p> : (
        <div className="list">
          {sick.map((s) => (
            <div className="list-row" key={s.id}>
              <span><strong style={{ fontWeight: 600 }}>{names.get(s.employee_id) ?? "Someone"}</strong> · {formatShort(s.day)}{s.part === "half" ? " · half day" : ""}{s.note ? <span className="muted"> · {s.note}</span> : null}</span>
              <button type="button" className="btn link" onClick={() => remove(s)}>Remove</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------- Year ---------- */

function YearView({ year, setYear, range, minCover }: {
  year: number; setYear: (y: number) => void; range: (y: number) => { start: ISODate; end: ISODate }; minCover: number;
}) {
  const navigate = useNavigate();
  const today = todayISO();
  const { start, end } = range(year);
  const { people } = usePeople();
  const holidays = usePublicHolidays(start, end);
  const [entries, setEntries] = useState<CalendarEntry[]>([]);
  useEffect(() => { fetchCalendar(start, end).then(setEntries); }, [start, end]);
  const closed = useMemo(() => new Map(holidays.days.filter((h) => h.is_closed).map((h) => [h.day, h.name])), [holidays.days]);
  const closedSet = useMemo(() => new Set(closed.keys()), [closed]);
  const byDay = useMemo(() => {
    const m = new Map<string, CalendarEntry[]>();
    for (const e of entries) m.set(e.day, [...(m.get(e.day) ?? []), e]);
    return m;
  }, [entries]);

  const months: string[] = [];
  for (let m = start.slice(0, 7); m <= end.slice(0, 7); m = shiftMonth(m, 1)) months.push(m);

  return (
    <section className="card" aria-labelledby="year-title">
      <div className="card-head">
        <div className="month-nav">
          <button type="button" className="icon-btn" onClick={() => setYear(year - 1)} aria-label="Previous year">‹</button>
          <h2 id="year-title" className="display" style={{ fontSize: 22, minWidth: 90, textAlign: "center" }}>{start.slice(5) === "01-01" ? year : `${year}–${String(year + 1).slice(2)}`}</h2>
          <button type="button" className="icon-btn" onClick={() => setYear(year + 1)} aria-label="Next year">›</button>
        </div>
        <span className="muted small">Pick a month to see who is off.</span>
      </div>
      <div className="year-grid">
        {months.map((m) => {
          const { from, to } = monthRange(m);
          const lead = isoWeekday(from) - 1;
          return (
            <button type="button" key={m} className="mini-month" onClick={() => navigate(`/leave?month=${m}`)} aria-label={`Open ${formatMonth(m)}`}>
              <span className="mini-title">{formatMonth(m)}</span>
              <span className="mini-days" aria-hidden="true">
                {["M", "T", "W", "T", "F", "S", "S"].map((l, i) => <span key={i} className="mini-head">{l}</span>)}
                {Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}
                {eachDay(from, to).map((d) => {
                  if (closed.has(d)) return <span key={d} className="mini closed" title={closed.get(d)}>{Number(d.slice(8))}</span>;
                  if (!isWorkingDay(d, closedSet)) return <span key={d} className="mini wkend">{Number(d.slice(8))}</span>;
                  const items = byDay.get(d) ?? [];
                  const employed = people.filter((p) => employedOn(p, d));
                  const n = inCount(d, employed, items);
                  const off = employed.length - n;
                  const cls = ["mini", n < minCover ? "under" : off > 0 ? "some" : "", d === today ? "today" : ""].join(" ");
                  return <span key={d} className={cls} title={off > 0 ? `${formatDays(off)} off, ${formatDays(n)} in` : undefined}>{Number(d.slice(8))}</span>;
                })}
              </span>
            </button>
          );
        })}
      </div>
      <div className="legend">
        <span><span className="blob some-swatch" />Someone off</span>
        <span><span className="blob under-swatch" />Fewer than {minCover} in</span>
        <span><span className="blob closed-swatch" />Warehouse closed</span>
      </div>
      <p className="small muted">Waiting requests count as off until they're decided.</p>
    </section>
  );
}

