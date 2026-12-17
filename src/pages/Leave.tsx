import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase, plainError } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useSettings, usePublicHolidays, yearStartOf, type PublicHoliday } from "../lib/settings";
import { addDays, eachDay, formatShort, isoWeekday, leaveYearOf, leaveYearRange, todayISO, type ISODate } from "../lib/dates";
import { daysWord, formatDays } from "../lib/leave";
import { chunkAfter, chunkBefore, initialRange } from "../lib/dayStrip";
import {
  csvCell, download, employedOn, fetchCalendar, fetchTeamBalances, formatMonth, inCount, isWorkingDay,
  monthRange, shiftMonth, shortNames, usePeople, type CalendarEntry, type Person, type TeamBalance,
} from "../lib/leaveData";
import { LeaveTabs } from "../components/LeaveTabs";
import { TeamStrip } from "../components/TeamStrip";

type Busy = { label: string; start_date: string; end_date: string };
type Sick = { id: string; employee_id: string; day: string; part: "full" | "half"; note: string | null };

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
          initialMonth={/^\d{4}-\d{2}$/.test(params.get("month") ?? "") ? params.get("month")! : null}
          onMonth={(m) => setParams(m === today.slice(0, 7) ? {} : { month: m }, { replace: true })}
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

/* ---------- Team calendar ---------- */

type Chunk = { entries: CalendarEntry[]; holidays: PublicHoliday[]; busy: Busy[] };
type Loaded = Chunk & { from: ISODate; to: ISODate };

async function loadChunk(from: ISODate, to: ISODate): Promise<Chunk> {
  const [cal, hol, bw] = await Promise.all([
    fetchCalendar(from, to),
    supabase.from("public_holidays").select("id, day, name, is_closed").gte("day", from).lte("day", to).order("day"),
    supabase.from("busy_weeks").select("label, start_date, end_date").lte("start_date", to).gte("end_date", from).order("start_date"),
  ]);
  return { entries: cal, holidays: (hol.data as PublicHoliday[]) ?? [], busy: (bw.data as Busy[]) ?? [] };
}

function mergeBusy(a: Busy[], b: Busy[]): Busy[] {
  const seen = new Set(a.map((x) => `${x.label}|${x.start_date}`));
  return [...a, ...b.filter((x) => !seen.has(`${x.label}|${x.start_date}`))].sort((x, y) => x.start_date.localeCompare(y.start_date));
}

function TeamMonth({ initialMonth, onMonth, minCover, ysMonth, ysDay }: {
  initialMonth: string | null; onMonth: (m: string) => void; minCover: number; ysMonth: number; ysDay: number;
}) {
  const { me } = useSession();
  const isManager = !!me?.is_manager;
  const today = todayISO();
  const [start] = useState(() => (initialMonth ? { day: `${initialMonth}-01`, lead: false } : { day: today, lead: true }));
  const [month, setMonth] = useState(start.day.slice(0, 7));
  const { people } = usePeople();

  // Days are loaded in pieces: about two months back and four ahead to start,
  // then two months more whenever the view comes near either end.
  const [data, setData] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(0);
  const dataRef = useRef(data);
  dataRef.current = data;
  const inflight = useRef({ left: false, right: false, gen: 0 });

  const reloadAll = useCallback(async () => {
    const f = inflight.current;
    const gen = ++f.gen;
    f.left = f.right = false;
    const r = dataRef.current ? { from: dataRef.current.from, to: dataRef.current.to } : initialRange(start.day);
    const c = await loadChunk(r.from, r.to);
    if (gen === f.gen) setData({ ...r, ...c });
  }, [start.day]);
  useEffect(() => void reloadAll(), [reloadAll]);

  const needMore = useCallback((side: "left" | "right") => {
    const d = dataRef.current, f = inflight.current;
    if (!d || f[side]) return;
    f[side] = true;
    const gen = f.gen;
    const r = side === "left" ? chunkBefore(d.from) : chunkAfter(d.to);
    setLoading((n) => n + 1);
    loadChunk(r.from, r.to).then((c) => {
      if (gen !== f.gen) return;
      setData((cur) => {
        // Only join a piece that sits right next to what is already loaded.
        if (!cur || (side === "left" ? addDays(r.to, 1) !== cur.from : addDays(cur.to, 1) !== r.from)) return cur;
        return {
          from: side === "left" ? r.from : cur.from,
          to: side === "right" ? r.to : cur.to,
          entries: [...cur.entries, ...c.entries],
          holidays: [...cur.holidays, ...c.holidays],
          busy: mergeBusy(cur.busy, c.busy),
        };
      });
      if (gen === f.gen) f[side] = false;
    }, () => {
      // Try again in a few seconds rather than on every scroll.
      window.setTimeout(() => { if (gen === f.gen) f[side] = false; }, 5000);
    }).finally(() => setLoading((n) => n - 1));
  }, []);

  const changeMonth = useCallback((m: string) => { setMonth(m); onMonth(m); }, [onMonth]);

  // Balances and sickness follow the leave year of the month in the heading.
  const ys = useMemo(() => ({ month: ysMonth, day: ysDay }), [ysMonth, ysDay]);
  const year = leaveYearOf(`${month}-01`, ys);
  const { start: yrStart, end: yrEnd } = leaveYearRange(year, ys);
  const [version, setVersion] = useState(0);
  const [balances, setBalances] = useState<{ year: number; rows: TeamBalance[] } | null>(null);
  const [sick, setSick] = useState<{ year: number; rows: Sick[] } | null>(null);
  useEffect(() => {
    let gone = false;
    fetchTeamBalances(year).then((rows) => { if (!gone) setBalances({ year, rows }); });
    return () => { gone = true; };
  }, [year, version]);
  useEffect(() => {
    if (!isManager) return;
    let gone = false;
    supabase.from("sick_days").select("id, employee_id, day, part, note").gte("day", yrStart).lte("day", yrEnd).order("day")
      .then(({ data: rows }) => { if (!gone) setSick({ year, rows: (rows as Sick[]) ?? [] }); });
    return () => { gone = true; };
  }, [isManager, year, yrStart, yrEnd, version]);
  const balanceRows = balances?.year === year ? balances.rows : [];
  const sickRows = sick?.year === year ? sick.rows : [];
  const sickInYear = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of sickRows) m.set(s.employee_id, (m.get(s.employee_id) ?? 0) + (s.part === "half" ? 0.5 : 1));
    return m;
  }, [sickRows]);
  const { from: mFrom, to: mTo } = monthRange(month);
  const sickThisMonth = sickRows.filter((s) => s.day >= mFrom && s.day <= mTo);

  const from = data?.from ?? start.day, to = data?.to ?? start.day;
  const holidays = data?.holidays;
  const entries = data?.entries;
  const closed = useMemo(() => new Map((holidays ?? []).filter((h) => h.is_closed).map((h) => [h.day, h.name])), [holidays]);
  const open = useMemo(() => new Map((holidays ?? []).filter((h) => !h.is_closed).map((h) => [h.day, h.name])), [holidays]);
  const closedSet = useMemo(() => new Set(closed.keys()), [closed]);
  const names = useMemo(() => shortNames(people), [people]);
  const balanceOf = useMemo(() => new Map(balanceRows.map((b) => [b.employee_id, b])), [balanceRows]);
  const shown = useMemo(() => people.filter((p) => (!p.start_date || p.start_date <= to) && (!p.end_date || p.end_date >= from)), [people, from, to]);
  const { byCell, byDay } = useMemo(() => {
    const byCell = new Map<string, CalendarEntry[]>();
    const byDay = new Map<string, CalendarEntry[]>();
    for (const e of entries ?? []) {
      const k = `${e.employee_id}|${e.day}`;
      byCell.set(k, [...(byCell.get(k) ?? []), e]);
      byDay.set(e.day, [...(byDay.get(e.day) ?? []), e]);
    }
    return { byCell, byDay };
  }, [entries]);
  const counts = useMemo(
    () => new Map(eachDay(from, to).map((d) => [d, isWorkingDay(d, closedSet) ? inCount(d, shown, byDay.get(d) ?? []) : null])),
    [from, to, closedSet, shown, byDay],
  );
  const busy = (data?.busy ?? []).filter((b) => b.start_date <= mTo && b.end_date >= mFrom);
  const daysLeft = useCallback((p: Person) => {
    const b = balanceOf.get(p.id);
    return b ? `${daysWord(b.days_left)} left` : null;
  }, [balanceOf]);

  function exportCsv() {
    const head = ["Person", "Allowance", "Carried over", "Taken", "Booked", "Waiting", "Unpaid", "Left", "Sick days"];
    const rows = balanceRows.map((b) => [
      `${b.first_name} ${b.last_name}`, b.allowance, b.carried_over, b.taken, b.booked, b.waiting, b.unpaid, b.days_left,
      sickInYear.get(b.employee_id) ?? 0,
    ]);
    download(`leave-balances-${year}.csv`, "text/csv;charset=utf-8", [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n");
  }

  const onSickChange = useCallback(() => { setVersion((v) => v + 1); void reloadAll(); }, [reloadAll]);

  return (
    <>
      <section className="card" aria-labelledby="month-title">
        {!data ? <p className="muted">Loading the calendar…</p> : (
          <TeamStrip
            from={from} to={to} today={today} start={start}
            people={shown} names={names} byCell={byCell} closed={closed} open={open} counts={counts} minCover={minCover}
            daysLeft={daysLeft} loading={loading > 0}
            aside={<span className="muted small">Everyone · at least {minCover} in on a working day</span>}
            onNeedMore={needMore} onMonthChange={changeMonth}
          >
            {busy.length > 0 && (
              <p className="note">Busy: {busy.map((b) => `${b.label} (${formatShort(b.start_date)} – ${formatShort(b.end_date)})`).join("; ")}</p>
            )}
          </TeamStrip>
        )}
        <Legend isManager={isManager} />
      </section>

      {isManager && <RecordSickness people={people} names={names} sick={sickThisMonth} onChange={onSickChange} />}

      {isManager && (
        <section className="card" aria-labelledby="balances-title">
          <div className="card-head">
            <h2 id="balances-title">Balances for {year} <span className="muted" style={{ fontWeight: 400 }}>· counted from the calendar</span></h2>
            <button type="button" className="btn" onClick={exportCsv} disabled={balanceRows.length === 0}>Export to CSV</button>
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
                {balanceRows.map((b) => (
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

