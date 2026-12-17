import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { supabase, plainError } from "../lib/supabase";
import { useSession } from "../lib/session";
import { usePublicHolidays, useSettings, yearStartOf } from "../lib/settings";
import { formatDayMonth, formatRange, leaveYearOf, leaveYearRange, todayISO, isoWeekday } from "../lib/dates";
import { daysWord, formatDays } from "../lib/leave";
import { describeRequest, fetchBalance, REQUEST_FIELDS, STATUS_LABEL, toRequest, type Balance, type LeaveRequest } from "../lib/leaveData";
import { LeaveTabs } from "../components/LeaveTabs";

const MONTH = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });

export function DateTile({ day }: { day: string }) {
  const [y, m, d] = day.split("-").map(Number);
  return (
    <span className="date-tile" aria-hidden="true">
      <span>{d}</span>
      <span>{MONTH.format(new Date(Date.UTC(y, m - 1, d))).toUpperCase()}</span>
    </span>
  );
}

export function MyLeave() {
  const { me } = useSession();
  const { settings, loaded } = useSettings();
  const location = useLocation();
  const today = todayISO();
  const ys = yearStartOf(settings);
  const current = leaveYearOf(today, ys);
  const [year, setYear] = useState<number | null>(null);
  const y = year ?? current;
  const { start, end } = leaveYearRange(y, ys);
  const [balance, setBalance] = useState<Balance | null>(null);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(
    (location.state as { sent?: string } | null)?.sent ? { kind: "ok", text: (location.state as { sent: string }).sent } : null,
  );
  const holidays = usePublicHolidays(start, end);

  const load = useCallback(async () => {
    if (!me || !loaded) return;
    const [b, r] = await Promise.all([
      fetchBalance(me.id, y),
      supabase.from("leave_requests").select(REQUEST_FIELDS).eq("employee_id", me.id)
        .lte("start_date", end).gte("end_date", start).order("start_date"),
    ]);
    setBalance(b);
    setRequests(((r.data as Record<string, unknown>[]) ?? []).map(toRequest));
  }, [me, loaded, y, start, end]);
  useEffect(() => void load(), [load]);

  async function cancel(r: LeaveRequest) {
    if (!window.confirm(`Cancel your request for ${formatRange(r.start_date, r.end_date)}?`)) return;
    const { error } = await supabase.rpc("cancel_leave", { p_request: r.id });
    setMsg(error ? { kind: "bad", text: plainError(error) } : { kind: "ok", text: "Request cancelled." });
    load();
  }

  if (!me) return null;
  const employed = (d: string) => (!me.start_date || me.start_date <= d) && (!me.end_date || me.end_date >= d);
  const closures = holidays.days.filter((h) => h.is_closed && isoWeekday(h.day) <= 5 && employed(h.day));
  const comingUp = requests.filter((r) => r.end_date >= today && (r.status === "waiting" || r.status === "approved"));
  const closuresToCome = closures.filter((h) => h.day >= today);
  const taken = [
    ...requests.filter((r) => r.end_date < today && r.status === "approved").map((r) => ({ key: r.id, day: r.start_date, title: r.leave_type === "unpaid" ? "Unpaid" : "Holiday", sub: `${formatRange(r.start_date, r.end_date)} · ${describeRequest(r)}` })),
    ...closures.filter((h) => h.day < today).map((h) => ({ key: h.id, day: h.day, title: h.name, sub: "Public holiday, warehouse closed · 1 day" })),
  ].sort((a, b) => (a.day < b.day ? 1 : -1));
  const notGoing = requests.filter((r) => r.status === "declined" || r.status === "cancelled");
  const total = balance ? balance.allowance + balance.carried_over - balance.carried_lapsed : 0;
  const pct = (n: number) => (total > 0 ? `${Math.min(100, (n / total) * 100)}%` : "0%");
  const years = [current - 1, current, current + 1];

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">{me.first_name}</p>
          <h1>My leave</h1>
        </div>
        <div className="seg" role="group" aria-label="Leave year">
          {years.map((v) => <button key={v} type="button" aria-pressed={v === y} onClick={() => setYear(v)}>{v}</button>)}
        </div>
      </div>
      <LeaveTabs />
      {msg && <p className={`note ${msg.kind}`} role="status">{msg.text}</p>}

      <div className="row">
        <section className="card wide" aria-labelledby="left-title">
          <h2 id="left-title" className="sr-only">Holiday left in {y}</h2>
          {!balance ? <p className="muted">Loading…</p> : balance.allowance === 0 && balance.closure_days === 0 ? (
            <p className="note info">Your {y} holiday allowance hasn't been set yet. A manager will add it.</p>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
                <span className="big-number">{formatDays(balance.days_left)}</span>
                <span style={{ fontSize: 16, color: "var(--ink-2)" }}>days left of {formatDays(total)}</span>
              </div>
              <div className="bar" role="img" aria-label={`${formatDays(balance.taken)} used, ${formatDays(balance.booked)} booked, ${formatDays(balance.waiting)} waiting, ${formatDays(balance.days_left)} left`}>
                <div style={{ width: pct(balance.taken), background: "var(--ink)" }} />
                <div style={{ width: pct(balance.booked), background: "var(--booked)" }} />
                <div style={{ width: pct(balance.waiting), background: "var(--blue-line)" }} />
              </div>
              <div className="stat-row">
                <div><strong>{formatDays(balance.taken)}</strong><span><span className="swatch" style={{ background: "var(--ink)" }} />Used</span></div>
                <div><strong>{formatDays(balance.booked)}</strong><span><span className="swatch" style={{ background: "var(--booked)" }} />Booked</span></div>
                <div><strong>{formatDays(balance.waiting)}</strong><span><span className="swatch" style={{ background: "var(--blue-line)" }} />Waiting</span></div>
                <div><strong>{formatDays(balance.unpaid)}</strong><span>Unpaid</span></div>
              </div>
              <p className="small muted">
                {formatDays(balance.allowance)} days this year{balance.carried_over > 0 ? `, plus ${formatDays(balance.carried_over)} carried over (use by ${formatDayMonth(balance.carry_over_use_by)})` : ""}.
                {balance.carried_lapsed > 0 ? ` ${formatDays(balance.carried_lapsed)} carried-over ${balance.carried_lapsed === 1 ? "day" : "days"} weren't used in time and have gone.` : ""}
                {" "}Public holidays when the warehouse is closed are included.
              </p>
            </>
          )}
          <Link to="/leave/request" className="btn primary" style={{ alignSelf: "flex-start" }}>Request leave</Link>
        </section>

        <section className="card narrow" aria-labelledby="coming-title">
          <h2 id="coming-title">Coming up</h2>
          {comingUp.length === 0 ? <p className="muted">Nothing booked.</p> : (
            <ul className="item-list">
              {comingUp.map((r) => (
                <li key={r.id}>
                  <DateTile day={r.start_date} />
                  <span className="item-main">
                    <strong>{r.leave_type === "unpaid" ? "Unpaid" : "Holiday"}</strong>
                    <span>{formatRange(r.start_date, r.end_date)} · {describeRequest(r)}</span>
                  </span>
                  <span className="item-side">
                    <span className={`status-${r.status}`}>{STATUS_LABEL[r.status]}</span>
                    {r.status === "waiting" && <button type="button" className="btn link" onClick={() => cancel(r)}>Cancel</button>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {comingUp.some((r) => r.status === "approved") && <p className="small muted">To cancel approved leave, ask a manager.</p>}
          {closuresToCome.length > 0 && (
            <Link to="/leave/public-holidays" className="small tap">Plus {closuresToCome.length} public {closuresToCome.length === 1 ? "holiday" : "holidays"} to come</Link>
          )}
        </section>
      </div>

      <div className="row">
        <section className="card wide" aria-labelledby="taken-title">
          <h2 id="taken-title">Taken</h2>
          {taken.length === 0 ? <p className="muted">Nothing taken yet in {y}.</p> : (
            <ul className="item-list">
              {taken.map((t) => (
                <li key={t.key}>
                  <DateTile day={t.day} />
                  <span className="item-main"><strong>{t.title}</strong><span>{t.sub}</span></span>
                  <span className="item-side muted">Taken</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        {notGoing.length > 0 && (
          <section className="card narrow" aria-labelledby="not-title">
            <h2 id="not-title">Declined or cancelled</h2>
            <ul className="item-list">
              {notGoing.map((r) => (
                <li key={r.id}>
                  <DateTile day={r.start_date} />
                  <span className="item-main">
                    <strong>{formatRange(r.start_date, r.end_date)}</strong>
                    <span>{daysWord(r.days)}{r.decline_reason ? ` · ${r.decline_reason}` : ""}</span>
                  </span>
                  <span className={`item-side status-${r.status}`}>{STATUS_LABEL[r.status]}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
