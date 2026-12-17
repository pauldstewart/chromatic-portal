import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase, plainError, sendQueuedEmails } from "../lib/supabase";
import { useSession } from "../lib/session";
import { useSettings, yearStartOf } from "../lib/settings";
import { addDays, eachDay, formatRange, formatShort, isoWeekday, leaveYearOf, todayISO, type ISODate } from "../lib/dates";
import { formatDays } from "../lib/leave";
import {
  describeRequest, employedOn, fetchCalendar, fetchTeamBalances, REQUEST_FIELDS, shortNames, toCover, toRequest, usePeople,
  type CalendarEntry, type CoverDay, type LeaveRequest,
} from "../lib/leaveData";

const DATE_FMT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });
const ASKED_FMT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London" });

function changed() { window.dispatchEvent(new Event("portal:leave-changed")); }

function coverText(c: CoverDay[] | undefined): { text: string; warn: boolean } {
  if (!c) return { text: "Checking…", warn: false };
  if (c.length === 0) return { text: "Fine every day", warn: false };
  const short = c.filter((x) => x.in_count < x.minimum);
  const busy = [...new Set(c.filter((x) => x.busy_label).map((x) => x.busy_label))];
  const parts: string[] = [];
  if (short.length) parts.push(`Too few in on ${short.map((x) => `${formatShort(x.day)} (${formatDays(x.in_count)})`).join(", ")}`);
  if (busy.length) parts.push(`Busy week: ${busy.join(", ")}`);
  return { text: parts.join(". "), warn: true };
}

export function Approvals() {
  const { me } = useSession();
  const { settings, loaded } = useSettings();
  const ys = yearStartOf(settings);
  const today = todayISO();
  const { people } = usePeople();
  const [all, setAll] = useState<{ id: string; first_name: string; last_name: string }[]>([]);
  const [waiting, setWaiting] = useState<LeaveRequest[]>([]);
  const [decided, setDecided] = useState<LeaveRequest[]>([]);
  const [upcoming, setUpcoming] = useState<LeaveRequest[]>([]);
  const [cover, setCover] = useState<Record<string, CoverDay[]>>({});
  const [left, setLeft] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    if (!loaded) return;
    const [w, d, u, everyone] = await Promise.all([
      supabase.from("leave_requests").select(REQUEST_FIELDS).eq("status", "waiting").order("created_at"),
      supabase.from("leave_requests").select(REQUEST_FIELDS).not("decided_at", "is", null).order("decided_at", { ascending: false }).limit(10),
      supabase.from("leave_requests").select(REQUEST_FIELDS).eq("status", "approved").gte("end_date", today).order("start_date").limit(100),
      // Names include people who have left, for older decisions.
      supabase.from("employees").select("id, first_name, last_name"),
    ]);
    const wr = ((w.data as Record<string, unknown>[]) ?? []).map(toRequest);
    setWaiting(wr);
    setDecided(((d.data as Record<string, unknown>[]) ?? []).map(toRequest));
    setUpcoming(((u.data as Record<string, unknown>[]) ?? []).map(toRequest));
    setAll((everyone.data as { id: string; first_name: string; last_name: string }[]) ?? []);
    const years = [...new Set(wr.map((r) => leaveYearOf(r.start_date, { month: settings.leave_year_start_month, day: settings.leave_year_start_day })))];
    const lefts: Record<string, number> = {};
    for (const y of years) for (const b of await fetchTeamBalances(y)) lefts[`${y}|${b.employee_id}`] = b.days_left;
    setLeft(lefts);
    const covers = await Promise.all(wr.map(async (r) => {
      const { data } = await supabase.rpc("request_cover_check", { p_request: r.id });
      return [r.id, toCover(data)] as const;
    }));
    setCover(Object.fromEntries(covers));
  }, [loaded, today, settings.leave_year_start_month, settings.leave_year_start_day]);
  useEffect(() => void load(), [load]);

  const names = useMemo(() => shortNames(all), [all]);
  const fullName = (id: string | null) => {
    const p = all.find((x) => x.id === id);
    return p ? `${p.first_name} ${p.last_name}` : "Someone";
  };
  const forMe = waiting.filter((r) => r.employee_id !== me?.id);
  const mine = waiting.filter((r) => r.employee_id === me?.id);
  const current = forMe.find((r) => r.id === selected) ?? forMe[0] ?? null;

  useEffect(() => { setReason(""); }, [current?.id]);

  async function decide(r: LeaveRequest, approve: boolean) {
    setMsg(null);
    if (!approve) {
      if (current?.id !== r.id) {
        setSelected(r.id);
        setMsg({ kind: "bad", text: `Add a reason for ${names.get(r.employee_id)}, then press Decline again.` });
        setTimeout(() => reasonRef.current?.focus(), 50);
        return;
      }
      if (!reason.trim()) {
        setMsg({ kind: "bad", text: "Add a reason so they know why." });
        reasonRef.current?.focus();
        return;
      }
    }
    setBusy(true);
    const { error } = await supabase.rpc("decide_leave", { p_request: r.id, p_approve: approve, p_reason: approve ? null : reason.trim() });
    setBusy(false);
    if (error) return setMsg({ kind: "bad", text: plainError(error) });
    setMsg({ kind: "ok", text: `${approve ? "Approved" : "Declined"}: ${names.get(r.employee_id)}, ${formatRange(r.start_date, r.end_date)}.` });
    setSelected(null);
    sendQueuedEmails();
    changed();
    load();
  }

  async function cancel(r: LeaveRequest) {
    if (!window.confirm(`Cancel ${fullName(r.employee_id)}'s approved leave on ${formatRange(r.start_date, r.end_date)}? The days go back to their allowance.`)) return;
    const { error } = await supabase.rpc("cancel_leave", { p_request: r.id });
    setMsg(error ? { kind: "bad", text: plainError(error) } : { kind: "ok", text: "Leave cancelled." });
    changed();
    load();
  }

  const yearOf = (d: string) => leaveYearOf(d, ys);

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Leave requests</h1>
          <p className="muted" style={{ marginTop: 6 }}>Requests you make yourself go to another manager.</p>
        </div>
      </div>
      {msg && <p className={`note ${msg.kind}`} role="status">{msg.text}</p>}

      <section className="card" aria-labelledby="waiting-title">
        <h2 id="waiting-title">Waiting for you</h2>
        {forMe.length === 0 ? <p className="muted">No leave requests to decide.</p> : (
          <div className="table-box">
            <table className="t">
              <thead>
                <tr>
                  <th scope="col">Person</th>
                  <th scope="col">Dates</th>
                  <th scope="col" className="num hide-sm">Days</th>
                  <th scope="col" className="hide-sm">Type</th>
                  <th scope="col" className="num hide-sm">Left after</th>
                  <th scope="col" className="hide-sm">Cover</th>
                  <th scope="col">Decision</th>
                </tr>
              </thead>
              <tbody>
                {forMe.map((r) => {
                  const c = coverText(cover[r.id]);
                  const l = left[`${yearOf(r.start_date)}|${r.employee_id}`];
                  return (
                    <tr key={r.id} className={current?.id === r.id ? "selected" : undefined}>
                      <th scope="row">
                        <button type="button" className="btn link row-pick" onClick={() => setSelected(r.id)} aria-pressed={current?.id === r.id}>{names.get(r.employee_id) ?? "Someone"}</button>
                      </th>
                      <td>
                        <span style={{ display: "block", fontWeight: 600 }}>{formatRange(r.start_date, r.end_date)}</span>
                        <span className="small muted">Asked {ASKED_FMT.format(new Date(r.created_at))}</span>
                        <span className="show-sm small">
                          {describeRequest(r)} · {r.leave_type === "unpaid" ? "Unpaid" : `${l != null ? formatDays(l) : "…"} left after`}
                          <span className={c.warn ? "under-text" : "muted"} style={{ display: "block" }}>Cover: {c.text}</span>
                        </span>
                      </td>
                      <td className="num hide-sm">{formatDays(r.days)}</td>
                      <td className="hide-sm">{r.leave_type === "unpaid" ? "Unpaid" : "Holiday"}</td>
                      <td className="num hide-sm">{r.leave_type === "unpaid" ? <span className="muted">No change</span> : l != null ? formatDays(l) : "…"}</td>
                      <td className="hide-sm"><span className={c.warn ? "under-text" : "status-approved"}>{c.text}</span></td>
                      <td>
                        <div className="decide">
                          <button type="button" className="btn primary" disabled={busy} onClick={() => decide(r, true)}>Approve</button>
                          <button type="button" className="btn" disabled={busy} onClick={() => decide(r, false)}>Decline</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {mine.length > 0 && (
          <p className="small muted">Your own {mine.length === 1 ? "request is" : "requests are"} waiting for another manager: {mine.map((r) => formatRange(r.start_date, r.end_date)).join("; ")}.</p>
        )}
      </section>

      {current && (
        <WeekGlance
          request={current}
          people={people}
          names={names}
          reason={reason}
          setReason={setReason}
          reasonRef={reasonRef}
        />
      )}

      <section className="card" aria-labelledby="booked-title">
        <h2 id="booked-title">Approved leave coming up</h2>
        {upcoming.length === 0 ? <p className="muted">Nothing approved yet.</p> : (
          <div className="list">
            {upcoming.map((r) => (
              <div className="list-row" key={r.id}>
                <span><strong style={{ fontWeight: 600 }}>{names.get(r.employee_id) ?? "Someone"}</strong> · {formatRange(r.start_date, r.end_date)} · {describeRequest(r)}</span>
                <button type="button" className="btn link" onClick={() => cancel(r)}>Cancel</button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="decided-title">
        <h2 id="decided-title">Decided recently</h2>
        {decided.length === 0 ? <p className="muted">Nothing decided yet.</p> : (
          <div className="table-box">
            <table className="t">
              <thead><tr><th scope="col">Person</th><th scope="col">Dates</th><th scope="col">Decision</th></tr></thead>
              <tbody>
                {decided.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{names.get(r.employee_id) ?? "Someone"}</th>
                    <td>{formatRange(r.start_date, r.end_date)}</td>
                    <td>
                      <span className={r.decline_reason ? "status-declined" : "status-approved"}>
                        {r.decline_reason ? "Declined" : "Approved"}
                      </span>
                      <span className="muted"> · {names.get(r.decided_by ?? "") ?? "a manager"}, {DATE_FMT.format(new Date(r.decided_at!))}</span>
                      {r.status === "cancelled" && <span className="muted"> · since cancelled</span>}
                      {r.decline_reason && <span className="small muted" style={{ display: "block" }}>{r.decline_reason}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="small muted">Every decision is kept with who made it and when.</p>
      </section>
    </main>
  );
}

function WeekGlance({ request, people, names, reason, setReason, reasonRef }: {
  request: LeaveRequest; people: { id: string; first_name: string; last_name: string; start_date: string | null; end_date: string | null }[];
  names: Map<string, string>; reason: string; setReason: (s: string) => void; reasonRef: React.RefObject<HTMLTextAreaElement>;
}) {
  // The working days of the week (or weeks, up to three) the request falls in.
  const monday = addDays(request.start_date, 1 - isoWeekday(request.start_date));
  const last = request.end_date < addDays(monday, 20) ? request.end_date : addDays(monday, 18);
  const friday = addDays(last, 5 - Math.min(5, isoWeekday(last)));
  const days = eachDay(monday, friday).filter((d) => isoWeekday(d) <= 5);
  const [entries, setEntries] = useState<CalendarEntry[]>([]);
  const [closed, setClosed] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    fetchCalendar(monday, friday).then(setEntries);
    supabase.from("public_holidays").select("day, name").eq("is_closed", true).gte("day", monday).lte("day", friday)
      .then(({ data }) => setClosed(new Map(((data as { day: string; name: string }[]) ?? []).map((h) => [h.day, h.name]))));
  }, [monday, friday]);
  const shown = people.filter((p) => days.some((d) => employedOn(p, d)));
  const who = names.get(request.employee_id) ?? "Someone";
  const inRequest = (d: ISODate) => d >= request.start_date && d <= request.end_date;

  function cell(pid: string, d: ISODate) {
    if (closed.has(d)) return <td key={d} className="closed" title={`Warehouse closed: ${closed.get(d)}`}><span className="sr-only">Closed</span></td>;
    const items = entries.filter((e) => e.employee_id === pid && e.day === d);
    if (!items.length) return <td key={d} />;
    const sick = items.find((e) => e.kind === "sick");
    const e = sick ?? items[0];
    const half = e.part !== "full";
    const cls = sick ? "c-sick" : e.status === "waiting" ? "c-wait" : e.kind === "unpaid" ? "c-unpaid" : "c-hol";
    const label = `${sick ? "Sick" : e.kind === "unpaid" ? "Unpaid" : "Holiday"}${half ? ", half day" : ""}${e.status === "waiting" ? ", waiting" : ""}`;
    return <td key={d} title={label}><span className={`blob ${cls}${half ? (e.part === "morning" ? " am" : " pm") : ""}`}><span className="sr-only">{label}</span></span></td>;
  }

  return (
    <section className="card" aria-labelledby="glance-title">
      <h2 id="glance-title">{who}'s {days.length > 5 ? "weeks" : "week"} at a glance · {formatShort(monday)} – {formatShort(friday)}</h2>
      <div className="table-box">
        <table className="cal glance">
          <thead>
            <tr>
              <th scope="col" className="who"><span className="sr-only">Person</span></th>
              {days.map((d) => <th scope="col" key={d} className={inRequest(d) ? "in-req" : undefined}>{formatShort(d).replace(/ \w+$/, "")}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id} className={p.id === request.employee_id ? "req-row" : undefined}>
                <th scope="row" className="who"><strong>{names.get(p.id)}</strong></th>
                {days.map((d) => (employedOn(p, d) ? cell(p.id, d) : <td key={d} className="out" />))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {request.note && (
        <div className="quote"><span className="small muted">{who}'s note</span><span>{request.note}</span></div>
      )}
      <label className="field">Reason if you decline (sent to {who})
        <textarea ref={reasonRef} rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
    </section>
  );
}
