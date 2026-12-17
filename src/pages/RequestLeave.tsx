import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase, plainError, sendQueuedEmails } from "../lib/supabase";
import { useSession } from "../lib/session";
import { usePublicHolidays, useSettings, yearStartOf } from "../lib/settings";
import { addDays, formatShort, isoWeekday, leaveYearOf, todayISO } from "../lib/dates";
import { countLeaveDays, daysWord, formatDays, type EndPart, type StartPart } from "../lib/leave";
import { fetchBalance, toCover, type Balance, type CoverDay } from "../lib/leaveData";

function nextWorkingDay(d: string): string {
  let x = addDays(d, 1);
  while (isoWeekday(x) > 5) x = addDays(x, 1);
  return x;
}

export function RequestLeave() {
  const { me } = useSession();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const today = todayISO();
  const ys = yearStartOf(settings);
  const [type, setType] = useState<"holiday" | "unpaid">("holiday");
  const [start, setStart] = useState(nextWorkingDay(today));
  const [end, setEnd] = useState(nextWorkingDay(today));
  const [startPart, setStartPart] = useState<StartPart>("full");
  const [endPart, setEndPart] = useState<EndPart>("full");
  const [note, setNote] = useState("");
  const [balance, setBalance] = useState<Balance | null>(null);
  const [cover, setCover] = useState<CoverDay[] | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  const valid = !!start && !!end && end >= start;
  const single = valid && start === end;
  const year = start ? leaveYearOf(start, ys) : leaveYearOf(today, ys);
  const splitYears = valid && leaveYearOf(end, ys) !== year;
  const holidays = usePublicHolidays(valid ? start : today, valid ? end : today);
  const closed = useMemo(() => new Set(holidays.days.filter((h) => h.is_closed).map((h) => h.day)), [holidays.days]);
  const sp: StartPart = single ? startPart : startPart === "morning" ? "full" : startPart;
  const ep: EndPart = single ? "full" : endPart;
  const days = valid ? countLeaveDays(start, end, sp, ep, closed) : 0;

  useEffect(() => {
    if (!me) return;
    fetchBalance(me.id, year).then(setBalance);
  }, [me, year]);

  useEffect(() => {
    setCover(null);
    if (!valid || splitYears || days === 0) return;
    const t = setTimeout(() => {
      supabase.rpc("cover_check", { p_start: start, p_end: end, p_start_part: sp, p_end_part: ep })
        .then(({ data, error }) => setCover(error ? null : toCover(data)));
    }, 250);
    return () => clearTimeout(t);
  }, [valid, splitYears, start, end, sp, ep, days]);

  function pickStart(v: string) {
    setStart(v);
    if (!end || end < v) setEnd(v);
    setError("");
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!valid) return setError("The last day must be on or after the first day.");
    if (splitYears) return setError("Split this into two requests, one for each leave year.");
    if (days === 0) return setError("Those dates are all weekends or closure days, so there is nothing to book.");
    setSending(true);
    const { error } = await supabase.rpc("request_leave", {
      p_type: type, p_start: start, p_end: end, p_start_part: sp, p_end_part: ep, p_note: note.trim() || null,
    });
    setSending(false);
    if (error) return setError(plainError(error));
    sendQueuedEmails();
    navigate("/leave/mine", { state: { sent: `Request sent for ${daysWord(days)}. A manager will approve it.` } });
  }

  const shortCover = (cover ?? []).filter((c) => c.in_count < c.minimum);
  const busyCover = (cover ?? []).filter((c) => c.busy_label);
  const stop = settings.cover_rule === "stop" && (cover?.length ?? 0) > 0;
  const leftAfter = balance ? balance.days_left - (type === "holiday" ? days : 0) : null;

  return (
    <main className="page narrow-page">
      <Link to="/leave/mine" className="back">← My leave</Link>
      <div className="page-head">
        <h1>Request leave</h1>
        {balance && <span className="pill">{formatDays(balance.days_left)} left</span>}
      </div>

      <form className="card" onSubmit={send} noValidate>
        <fieldset className="plain">
          <legend className="field-label">Type</legend>
          <div className="toggle">
            <button type="button" aria-pressed={type === "holiday"} onClick={() => setType("holiday")}>Holiday</button>
            <button type="button" aria-pressed={type === "unpaid"} onClick={() => setType("unpaid")}>Unpaid</button>
          </div>
        </fieldset>

        <div className="fields">
          <label className="field">From
            <input type="date" value={start} onChange={(e) => pickStart(e.target.value)} required />
          </label>
          <label className="field">To
            <input type="date" value={end} min={start} onChange={(e) => { setEnd(e.target.value); setError(""); }} required />
          </label>
        </div>

        {valid && single && (
          <fieldset className="plain">
            <legend className="field-label">{formatShort(start)}</legend>
            <div className="toggle">
              <button type="button" aria-pressed={startPart === "full"} onClick={() => setStartPart("full")}>Full day</button>
              <button type="button" aria-pressed={startPart === "morning"} onClick={() => setStartPart("morning")}>Morning only</button>
              <button type="button" aria-pressed={startPart === "afternoon"} onClick={() => setStartPart("afternoon")}>Afternoon only</button>
            </div>
          </fieldset>
        )}
        {valid && !single && (
          <div className="fields">
            <fieldset className="plain" style={{ flex: "1 1 220px" }}>
              <legend className="field-label">First day · {formatShort(start)}</legend>
              <div className="toggle">
                <button type="button" aria-pressed={sp === "full"} onClick={() => setStartPart("full")}>Full day</button>
                <button type="button" aria-pressed={sp === "afternoon"} onClick={() => setStartPart("afternoon")}>Afternoon only</button>
              </div>
            </fieldset>
            <fieldset className="plain" style={{ flex: "1 1 220px" }}>
              <legend className="field-label">Last day · {formatShort(end)}</legend>
              <div className="toggle">
                <button type="button" aria-pressed={endPart === "full"} onClick={() => setEndPart("full")}>Full day</button>
                <button type="button" aria-pressed={endPart === "morning"} onClick={() => setEndPart("morning")}>Morning only</button>
              </div>
            </fieldset>
          </div>
        )}

        <div className="sum-box" aria-live="polite">
          <div className="sum-line">
            <span>{type === "holiday" ? "Uses from your allowance" : "Unpaid, not from your allowance"}</span>
            <strong className="display" style={{ fontSize: 26 }}>{daysWord(days)}</strong>
          </div>
          {leftAfter != null && (
            <div className="sum-line">
              <span className="muted">Left after this</span>
              <strong>{formatDays(leftAfter)}{type === "unpaid" ? <span className="muted" style={{ fontWeight: 400 }}> (no change)</span> : null}</strong>
            </div>
          )}
          {leftAfter != null && leftAfter < 0 && type === "holiday" && (
            <p className="note">That's more than you have left. A manager may decline it, or you could book some as unpaid.</p>
          )}
          {splitYears && <p className="note bad">Split this into two requests, one for each leave year.</p>}
          {valid && !splitYears && days === 0 && <p className="note bad">Those dates are all weekends or closure days, so there is nothing to book.</p>}
        </div>

        {cover && days > 0 && (
          cover.length === 0 ? (
            <p className="note ok">Cover is fine: at least {settings.min_cover} in on each of those days.</p>
          ) : (
            <div className={`note ${stop ? "bad" : ""}`}>
              {shortCover.length > 0 && (
                <p>Too few people would be in on {shortCover.map((c) => `${formatShort(c.day)} (${formatDays(c.in_count)} in)`).join(", ")}.</p>
              )}
              {busyCover.length > 0 && <p>That's a busy week: {[...new Set(busyCover.map((c) => c.busy_label))].join(", ")}.</p>}
              <p>{stop ? "Pick other dates or talk to a manager." : "You can still send it; a manager will decide."}</p>
            </div>
          )
        )}

        <label className="field">Note for your manager (optional)
          <textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. family wedding" />
        </label>

        {error && <p className="note bad" role="alert">{error}</p>}

        <button type="submit" className="btn primary big" disabled={sending || !valid || days === 0 || splitYears || stop}>
          {sending ? "Sending…" : "Send request"}
        </button>
        <p className="small muted" style={{ textAlign: "center" }}>A manager approves it. Off sick? Tell a manager; they record it.</p>
      </form>
    </main>
  );
}
