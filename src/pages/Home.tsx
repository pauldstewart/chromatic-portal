import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useSession } from "../lib/session";
import { usePublicHolidays, useSettings, yearStartOf } from "../lib/settings";
import { addDays, formatDayMonth, formatLong, formatRange, formatWeekdayDayMonth, leaveYearOf, todayISO } from "../lib/dates";
import { daysWord, formatDays } from "../lib/leave";
import { showMonthName } from "../lib/payslips";

type Balance = {
  allowance: number; carried_over: number; carry_over_use_by: string; carried_lapsed: number;
  taken: number; booked: number; waiting: number; unpaid: number; days_left: number;
};
type Request = {
  id: string; leave_type: "holiday" | "unpaid"; start_date: string; end_date: string;
  start_part: string; end_part: string; days: number; status: string; decline_reason?: string | null;
};

const STATUS: Record<string, string> = { waiting: "Waiting for approval", approved: "Approved", declined: "Declined", cancelled: "Cancelled" };

function describe(r: Request): string {
  if (r.start_date === r.end_date && r.start_part !== "full") return `Half day (${r.start_part})`;
  return daysWord(Number(r.days)) + (r.leave_type === "unpaid" ? " unpaid" : "");
}

function greeting(): string {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/London" }).format(new Date()));
  return h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening";
}

export function Home() {
  const { me } = useSession();
  const { settings, loaded } = useSettings();
  const today = todayISO();
  const year = leaveYearOf(today, yearStartOf(settings));
  const [balance, setBalance] = useState<Balance | null>(null);
  const [requests, setRequests] = useState<Request[]>([]);
  // Decisions aren't emailed, so a recent decline shows here with its reason.
  const [declined, setDeclined] = useState<Request[]>([]);
  const [waitingForMe, setWaitingForMe] = useState(0);
  // Only which month, and whether it's been opened: never any figures.
  const [payslip, setPayslip] = useState<{ pay_month: string; first_opened_at: string | null } | null>(null);
  const holidays = usePublicHolidays(today, addDays(today, 400));

  useEffect(() => {
    if (!me || !loaded) return;
    supabase.rpc("leave_balance", { p_employee: me.id, p_year: year }).then(({ data }) => {
      const b = Array.isArray(data) ? data[0] : null;
      setBalance(b ? (Object.fromEntries(Object.entries(b).map(([k, v]) => [k, k === "carry_over_use_by" ? v : Number(v)])) as Balance) : null);
    });
    supabase.from("leave_requests").select("id, leave_type, start_date, end_date, start_part, end_part, days, status")
      .eq("employee_id", me.id).gte("end_date", today).in("status", ["waiting", "approved"]).order("start_date").limit(5)
      .then(({ data }) => setRequests((data as Request[]) ?? []));
    supabase.from("leave_requests").select("id, leave_type, start_date, end_date, start_part, end_part, days, status, decline_reason")
      .eq("employee_id", me.id).eq("status", "declined").gte("decided_at", new Date(Date.now() - 14 * 86400000).toISOString())
      .order("decided_at", { ascending: false }).limit(3)
      .then(({ data }) => setDeclined((data as Request[]) ?? []));
    supabase.from("payslips").select("pay_month, first_opened_at")
      .eq("employee_id", me.id).not("sent_at", "is", null).is("pulled_back_at", null)
      .order("pay_month", { ascending: false }).limit(1)
      .then(({ data }) => setPayslip(data?.[0] ?? null));
    if (me.is_manager) {
      supabase.from("leave_requests").select("id", { count: "exact", head: true }).eq("status", "waiting").neq("employee_id", me.id)
        .then(({ count }) => setWaitingForMe(count ?? 0));
    }
  }, [me, loaded, year, today]);

  if (!me) return null;
  const closures = holidays.days.filter((d) => d.is_closed);
  const next = closures[0];
  const after = closures[1];
  const total = balance ? balance.allowance + balance.carried_over - balance.carried_lapsed : 0;
  const pct = (n: number) => (total > 0 ? `${Math.min(100, (n / total) * 100)}%` : "0%");
  const carriedLeft = balance && balance.carried_over > 0 && today <= balance.carry_over_use_by;

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <p className="eyebrow">{formatLong(today)}</p>
          <h1>{greeting()}, {me.first_name}</h1>
        </div>
        <Link to="/leave/request" className="btn primary">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          Request leave
        </Link>
      </div>

      <div className="row">
        <section className="card wide" aria-labelledby="holiday-left">
          <div className="card-head">
            <h2 id="holiday-left">Holiday left · {year}</h2>
            <Link to="/leave/mine" style={{ fontSize: 14, fontWeight: 500 }}>See my leave</Link>
          </div>
          {!balance ? <p className="muted">Loading…</p> : balance.allowance === 0 ? (
            <p className="note info">Your {year} holiday allowance hasn't been set yet. A manager will add it.</p>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
                <span className="big-number">{formatDays(balance.days_left)}</span>
                <span style={{ fontSize: 16, color: "var(--ink-2)" }}>
                  days left of {formatDays(total)}
                  {balance.carried_over > 0 && <span className="muted"> ({formatDays(balance.allowance)} this year + {formatDays(balance.carried_over - balance.carried_lapsed)} carried over)</span>}
                </span>
              </div>
              <div className="bar" role="img" aria-label={`${formatDays(balance.taken)} used, ${formatDays(balance.booked)} booked, ${formatDays(balance.waiting)} waiting, ${formatDays(balance.days_left)} left`}>
                <div style={{ width: pct(balance.taken), background: "var(--ink)" }} />
                <div style={{ width: pct(balance.booked), background: "var(--booked)" }} />
                <div style={{ width: pct(balance.waiting), background: "var(--blue-line)" }} />
              </div>
              <div className="legend">
                <span><span className="swatch" style={{ background: "var(--ink)" }} />Used {formatDays(balance.taken)}</span>
                <span><span className="swatch" style={{ background: "var(--booked)" }} />Booked {formatDays(balance.booked)}</span>
                <span><span className="swatch" style={{ background: "var(--blue-line)" }} />Waiting {formatDays(balance.waiting)}</span>
                <span><span className="swatch" style={{ background: "#E9ECF1", border: "1px solid var(--field)" }} />Left {formatDays(balance.days_left)}</span>
              </div>
              {carriedLeft && (
                <p className="note">Your {formatDays(balance.carried_over)} carried-over {balance.carried_over === 1 ? "day needs" : "days need"} to be used by {formatDayMonth(balance.carry_over_use_by)}.</p>
              )}
            </>
          )}
          {declined.map((r) => (
            <p key={r.id} className="note bad">
              Your request for {formatRange(r.start_date, r.end_date)} was declined{r.decline_reason ? `: ${r.decline_reason}` : "."}
            </p>
          ))}
          {requests.length > 0 && (
            <div className="list" style={{ borderTop: "1px solid var(--line-2)", paddingTop: 14 }}>
              {requests.map((r) => (
                <div className="list-row" key={r.id}>
                  <span><strong style={{ fontWeight: 600 }}>{formatRange(r.start_date, r.end_date)}</strong> · {describe(r)}</span>
                  <span className={`status-${r.status}`}>{STATUS[r.status]}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        {me.is_manager && (
          <section className="card narrow">
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <h2>Waiting for you</h2>
              {waitingForMe > 0 && <span className="count">{waitingForMe}</span>}
            </div>
            <p className="muted">{waitingForMe === 0 ? "No leave requests to decide." : `${waitingForMe} leave ${waitingForMe === 1 ? "request needs" : "requests need"} a decision.`}</p>
            <Link to="/approvals" className="btn" style={{ marginTop: "auto" }}>Review requests</Link>
          </section>
        )}

        {!me.is_manager && next && (
          <section className="card narrow">
            <NextClosure next={next} after={after} />
          </section>
        )}
      </div>

      {((me.is_manager && next) || payslip) && (
        <div className="row">
          {me.is_manager && next && <section className="card narrow"><NextClosure next={next} after={after} /></section>}
          {payslip && (
            <section className="card narrow" aria-labelledby="payslip-title">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <h2 id="payslip-title">Payslips</h2>
                {!payslip.first_opened_at && <span className="badge-new">New</span>}
              </div>
              <p className="muted">
                {payslip.first_opened_at ? `Your latest is ${showMonthName(payslip.pay_month)}.` : `Your ${showMonthName(payslip.pay_month)} payslip is ready.`}
              </p>
              <Link to="/payslips" className="btn" style={{ marginTop: "auto" }}>{payslip.first_opened_at ? "See payslips" : "Open payslips"}</Link>
            </section>
          )}
        </div>
      )}
    </main>
  );
}

function NextClosure({ next, after }: { next: { day: string; name: string }; after?: { day: string; name: string } }) {
  return (
    <>
      <h2>Next closure</h2>
      <strong className="display" style={{ fontSize: 24 }}>{formatWeekdayDayMonth(next.day)}</strong>
      <span style={{ fontSize: 14, color: "var(--ink-2)" }}>{next.name} · closed</span>
      <span className="small muted">Comes off everyone's allowance.{after ? ` Then ${after.name}, ${formatDayMonth(after.day)}.` : ""}</span>
      <Link to="/leave/public-holidays" style={{ fontSize: 14, fontWeight: 500 }}>All public holidays</Link>
    </>
  );
}
