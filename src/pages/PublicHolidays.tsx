import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useSession } from "../lib/session";
import { usePublicHolidays, useSettings, yearStartOf } from "../lib/settings";
import { formatShort, isoWeekday, leaveYearOf, leaveYearRange, todayISO, toUTC, type ISODate } from "../lib/dates";
import { formatDays } from "../lib/leave";
import { download, fetchBalance, type Balance } from "../lib/leaveData";
import { LeaveTabs } from "../components/LeaveTabs";
import { DateTile } from "./MyLeave";

const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });
// Holidays with a fixed date. When one falls at a weekend the day off moves.
const FIXED: [RegExp, string][] = [
  [/new year/i, "01-01"], [/st patrick/i, "03-17"], [/boyne/i, "07-12"], [/christmas/i, "12-25"], [/boxing/i, "12-26"],
];

function ordinal(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

/** "Friday", or "Monday · moved from Saturday 25th" */
function weekdayLine(day: ISODate, name: string): string {
  const wd = WEEKDAY.format(toUTC(day));
  const fixed = FIXED.find(([re]) => re.test(name))?.[1];
  if (!fixed || day.slice(5) === fixed) return wd;
  const was = `${day.slice(0, 4)}-${fixed}`;
  return `${wd} · moved from ${WEEKDAY.format(toUTC(was))} ${ordinal(Number(fixed.slice(3)))}`;
}

function untilLabel(today: ISODate, day: ISODate): string {
  const days = Math.round((toUTC(day).getTime() - toUTC(today).getTime()) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Next · tomorrow";
  if (days < 14) return `Next · in ${days} days`;
  return `Next · in ${Math.round(days / 7)} weeks`;
}

function icsDate(d: ISODate) { return d.replace(/-/g, ""); }
function icsText(s: string) { return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,"); }

export function PublicHolidays() {
  const { me } = useSession();
  const { settings, loaded } = useSettings();
  const today = todayISO();
  const ys = yearStartOf(settings);
  const current = leaveYearOf(today, ys);
  const [year, setYear] = useState<number | null>(null);
  const y = year ?? current;
  const { start, end } = leaveYearRange(y, ys);
  const holidays = usePublicHolidays(start, end);
  const [balance, setBalance] = useState<Balance | null>(null);

  useEffect(() => {
    if (!me || !loaded) return;
    fetchBalance(me.id, y).then(setBalance);
  }, [me, loaded, y]);

  const closed = holidays.days.filter((h) => h.is_closed && isoWeekday(h.day) <= 5);
  const open = holidays.days.filter((h) => !h.is_closed && isoWeekday(h.day) <= 5);
  const next = closed.find((h) => h.day >= today);
  const takenCount = closed.filter((h) => h.day < today).length;
  const yearLabel = start.slice(5) === "01-01" ? String(y) : `${y}–${String(y + 1).slice(2)}`;

  function addToCalendar() {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Chromatic Materials//Portal//EN", "CALSCALE:GREGORIAN",
      `X-WR-CALNAME:${icsText(`Chromatic: warehouse closed ${yearLabel}`)}`,
      ...closed.flatMap((h) => [
        "BEGIN:VEVENT", `UID:closed-${h.day}@portal.chromaticmaterials.com`, `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${icsDate(h.day)}`, `DTEND;VALUE=DATE:${icsDate(addDay(h.day))}`,
        `SUMMARY:${icsText(`${h.name} (warehouse closed)`)}`, "TRANSP:TRANSPARENT", "END:VEVENT",
      ]),
      "END:VCALENDAR",
    ];
    download(`chromatic-closed-${yearLabel}.ics`, "text/calendar;charset=utf-8", lines.join("\r\n") + "\r\n");
  }

  const choose = balance ? Math.max(0, balance.allowance - balance.closure_days) : 0;
  const totalLeave = balance ? balance.allowance : 0;

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Public holidays {yearLabel}</h1>
          <p className="muted" style={{ marginTop: 6, maxWidth: 640 }}>The days the warehouse is closed. They're taken from everyone's annual leave, so you don't need to book them.</p>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <div className="seg" role="group" aria-label="Year">
            {[current - 1, current, current + 1].map((v) => <button key={v} type="button" aria-pressed={v === y} onClick={() => setYear(v)}>{v}</button>)}
          </div>
          <button type="button" className="btn" onClick={addToCalendar} disabled={closed.length === 0}>Add to my phone's calendar</button>
        </div>
      </div>
      <LeaveTabs />

      <div className="row">
        <section className="card wide" aria-labelledby="closed-title">
          <div className="card-head">
            <h2 id="closed-title">Warehouse closed · {closed.length} {closed.length === 1 ? "day" : "days"}</h2>
            {closed.length > 0 && <span className="muted small">{takenCount} taken, {closed.length - takenCount} to come</span>}
          </div>
          {!holidays.loaded ? <p className="muted">Loading…</p> : closed.length === 0 ? (
            <p className="muted">No closure days set for {yearLabel} yet. A manager adds them in Settings.</p>
          ) : (
            <ul className="item-list">
              {closed.map((h) => (
                <li key={h.id} className={h === next ? "is-next" : undefined}>
                  <DateTile day={h.day} />
                  <span className="item-main"><strong>{h.name}</strong><span>{weekdayLine(h.day, h.name)}</span></span>
                  <span className="item-side">
                    {h.day < today ? <span className="muted">Taken</span> : h === next ? <span className="status-waiting">{untilLabel(today, h.day)}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="col narrow-col">
          {balance && totalLeave > 0 && (
            <section className="card" aria-labelledby="yours-title">
              <h2 id="yours-title">Your annual leave · {yearLabel}</h2>
              <div className="bar" role="img" aria-label={`${formatDays(totalLeave)} days: ${formatDays(balance.closure_days)} public holidays and ${formatDays(choose)} days you choose`}>
                <div style={{ width: `${(balance.closure_days / totalLeave) * 100}%`, background: "var(--ink)" }} />
                <div style={{ width: `${(choose / totalLeave) * 100}%`, background: "var(--blue)" }} />
              </div>
              <div className="list">
                <div className="list-row"><span><span className="swatch" style={{ background: "var(--ink)" }} /> Public holidays</span><strong>{formatDays(balance.closure_days)} days</strong></div>
                <div className="list-row"><span><span className="swatch" style={{ background: "var(--blue)" }} /> Yours to choose</span><strong>{formatDays(choose)} days</strong></div>
                <div className="list-row" style={{ borderTop: "1px solid var(--line-2)", paddingTop: 10 }}><span>Annual leave</span><strong>{formatDays(totalLeave)} days</strong></div>
              </div>
              <Link to="/leave/request" className="btn primary">Request leave</Link>
            </section>
          )}

          <section className="card" aria-labelledby="open-title">
            <h2 id="open-title">Bank holidays we're open</h2>
            <p className="small muted">Normal working days. Book one as holiday if you want it off.</p>
            {open.length === 0 ? <p className="muted small">None this year.</p> : (
              <div className="list">
                {open.map((h) => (
                  <div className="list-row" key={h.id}><span>{h.name}</span><span className="muted">{formatShort(h.day)}</span></div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

function addDay(d: ISODate): ISODate {
  const x = toUTC(d);
  x.setUTCDate(x.getUTCDate() + 1);
  return x.toISOString().slice(0, 10);
}
