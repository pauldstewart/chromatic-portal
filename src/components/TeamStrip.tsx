// The team calendar as one continuous strip of days. It is built on the
// browser's own sideways scrolling (so a swipe or a trackpad keeps its
// momentum), with mouse dragging, Shift + wheel and the arrow keys added on
// top. The Person column stays put while the days move under it.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { eachDay, formatLong, formatShort, isoWeekday, type ISODate } from "../lib/dates";
import { formatDays } from "../lib/leave";
import { SHORT_MONTH, dayNumber, mainMonth } from "../lib/dayStrip";
import { employedOn, entryAmount, formatMonth, partLabel, type CalendarEntry, type Person } from "../lib/leaveData";

const WEEKDAY_LETTER = ["", "M", "T", "W", "T", "F", "S", "S"];
/** Days kept loaded beyond each edge of the view before more are asked for. */
const MARGIN = 21;
/** How far the mouse must move before a press becomes a drag. */
const DRAG_THRESHOLD = 5;

type Layout = { colW: number; personW: number };
type Pending = { num: number; lead: boolean; smooth: boolean };

export type StripProps = {
  from: ISODate;
  to: ISODate;
  today: ISODate;
  /** Where to open: a day, and whether to show about a week before it. */
  start: { day: ISODate; lead: boolean };
  people: Person[];
  names: Map<string, string>;
  byCell: Map<string, CalendarEntry[]>;
  closed: Map<string, string>;
  open: Map<string, string>;
  counts: Map<string, number | null>;
  minCover: number;
  daysLeft: (p: Person) => string | null;
  loading: boolean;
  aside: ReactNode;
  children?: ReactNode;
  onNeedMore: (side: "left" | "right") => void;
  onMonthChange: (month: string) => void;
};

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function TeamStrip(props: StripProps) {
  const { from, to, today, people, names, byCell, closed, open, counts, minCover } = props;
  const fromNum = dayNumber(from);
  const toNum = dayNumber(to);
  const days = useMemo(() => eachDay(from, to), [from, to]);

  const scroller = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<Layout>({ colW: 30, personW: 150 });
  const [month, setMonth] = useState(props.start.day.slice(0, 7));
  const [sel, setSel] = useState<ISODate | null>(null);
  const [dragging, setDragging] = useState(false);

  // The latest values, for event handlers that outlive a render.
  const live = useRef({ fromNum, toNum, layout, month, props });
  live.current = { fromNum, toNum, layout, month, props };

  const prev = useRef({ fromNum, toNum, layout });
  const target = useRef<Layout | null>(null);
  const anchor = useRef<number | null>(null);
  const placed = useRef(false);
  const pending = useRef<Pending | null>({ num: dayNumber(props.start.day), lead: props.start.lead, smooth: false });
  const navMonth = useRef<{ month: string; until: number } | null>(null);
  const navCheck = useRef<{ num: number; tries: number } | null>(null);
  const navTimer = useRef(0);
  const drag = useRef<{ id: number; x: number; sl: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const raf = useRef(0);

  /** Heading and loading follow whatever is in view. */
  const onFrame = useCallback(() => {
    raf.current = 0;
    const n = scroller.current;
    if (!n || !n.clientWidth || !placed.current) return;
    const { fromNum, toNum, layout, month, props } = live.current;
    const i0 = n.scrollLeft / layout.colW;
    const i1 = (n.scrollLeft + n.clientWidth - layout.personW) / layout.colW;
    const m = mainMonth(props.from, i0, i1);
    if (m && m !== month) setMonth(m);
    if (i0 < MARGIN) props.onNeedMore("left");
    if (i1 > toNum - fromNum + 1 - MARGIN) props.onNeedMore("right");
  }, []);

  const schedule = useCallback(() => {
    if (!raf.current) raf.current = requestAnimationFrame(onFrame);
  }, [onFrame]);

  /** A smooth scroll can be cut short by the browser: if it stopped off target, finish the move. */
  const checkNav = useCallback(() => {
    const n = scroller.current, c = navCheck.current;
    if (!n || !c) return;
    const { fromNum, layout } = live.current;
    const want = Math.min((c.num - fromNum) * layout.colW, n.scrollWidth - n.clientWidth);
    if (Math.abs(n.scrollLeft - want) <= 2 || c.tries >= 2) { navCheck.current = null; return; }
    c.tries += 1;
    n.scrollTo({ left: want, behavior: "smooth" });
    window.clearTimeout(navTimer.current);
    navTimer.current = window.setTimeout(checkNav, 1500);
  }, []);

  /** Scroll to the waiting target once enough days are loaded around it. */
  const flush = useCallback(() => {
    const p = pending.current, n = scroller.current;
    if (!p || !n || !n.clientWidth) return;
    const { fromNum, toNum, layout, props } = live.current;
    const visible = Math.max(1, Math.floor((n.clientWidth - layout.personW) / layout.colW));
    const first = p.lead ? p.num - Math.min(7, Math.floor(visible * 0.3)) : p.num;
    if (first - fromNum < MARGIN) { props.onNeedMore("left"); return; }
    if (toNum - (first + visible) < MARGIN) { props.onNeedMore("right"); return; }
    pending.current = null;
    placed.current = true;
    const smooth = p.smooth && !reducedMotion();
    n.scrollTo({ left: (first - fromNum) * layout.colW, behavior: smooth ? "smooth" : "auto" });
    schedule();
    if (smooth) {
      navCheck.current = { num: first, tries: 0 };
      window.clearTimeout(navTimer.current);
      navTimer.current = window.setTimeout(checkNav, 1500);
    }
  }, [schedule, checkNav]);

  /** Column widths: about a month across on a computer, at least 36 px on a phone. */
  const measure = useCallback(() => {
    const n = scroller.current;
    if (!n || !n.clientWidth) return;
    const w = n.clientWidth, small = w < 560;
    const personW = small ? 104 : 150;
    const colW = Math.max(small ? 36 : 26, Math.floor((w - personW) / 31));
    target.current = { colW, personW };
    const cur = live.current.layout;
    if (colW === cur.colW && personW === cur.personW) return;
    if (placed.current) anchor.current = live.current.fromNum + n.scrollLeft / cur.colW;
    setLayout({ colW, personW });
  }, []);

  useLayoutEffect(() => {
    const n = scroller.current;
    if (!n) return;
    const onScroll = () => schedule();
    const onWheel = (e: WheelEvent) => {
      // Shift + wheel pans sideways. Browsers that already turn it into
      // sideways scrolling report deltaX, and are left alone.
      if (!e.shiftKey || e.deltaX !== 0 || e.deltaY === 0) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? n.clientWidth : 1;
      n.scrollLeft += e.deltaY * unit;
      navMonth.current = null; navCheck.current = null;
    };
    n.addEventListener("scroll", onScroll, { passive: true });
    n.addEventListener("wheel", onWheel, { passive: false });
    n.addEventListener("scrollend", checkNav);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => measure()) : null;
    ro?.observe(n);
    measure();
    return () => {
      n.removeEventListener("scroll", onScroll);
      n.removeEventListener("wheel", onWheel);
      n.removeEventListener("scrollend", checkNav);
      ro?.disconnect();
      cancelAnimationFrame(raf.current);
      window.clearTimeout(navTimer.current);
    };
  }, [schedule, measure, checkNav]);

  // After each render: keep the same days in view when columns change width
  // or days are added on the left, then carry out any waiting scroll.
  useLayoutEffect(() => {
    const n = scroller.current;
    const pv = prev.current;
    prev.current = { fromNum, toNum, layout };
    if (!n) return;
    if (pv.layout.colW !== layout.colW || pv.layout.personW !== layout.personW) {
      if (anchor.current !== null) {
        const before = n.scrollLeft;
        n.scrollLeft = (anchor.current - fromNum) * layout.colW;
        if (drag.current) drag.current.sl += n.scrollLeft - before;
      }
      anchor.current = null;
    } else if (pv.fromNum !== fromNum) {
      const delta = (pv.fromNum - fromNum) * layout.colW;
      n.scrollLeft += delta;
      if (drag.current) drag.current.sl += delta;
    }
    if (pv.fromNum !== fromNum || pv.toNum !== toNum || pv.layout !== layout) schedule();
    const t = target.current;
    if (t && t.colW === layout.colW && t.personW === layout.personW) flush();
  });

  useEffect(() => { live.current.props.onMonthChange(month); }, [month]);

  function nav(dir: number) {
    const now = Date.now();
    const base = navMonth.current && now < navMonth.current.until ? navMonth.current.month : month;
    const [y, m] = base.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1 + dir, 1));
    const next = t.toISOString().slice(0, 7);
    navMonth.current = { month: next, until: now + 1200 };
    pending.current = { num: dayNumber(`${next}-01`), lead: false, smooth: true };
    flush();
  }

  function goToday() {
    navMonth.current = null;
    pending.current = { num: dayNumber(today), lead: true, smooth: true };
    flush();
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    navMonth.current = null; navCheck.current = null;
    suppressClick.current = false;
    if (e.pointerType !== "mouse" || e.button !== 0 || !scroller.current) return;
    drag.current = { id: e.pointerId, x: e.clientX, sl: scroller.current.scrollLeft, moved: false };
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current, n = scroller.current;
    if (!d || !n || e.pointerId !== d.id) return;
    if (!(e.buttons & 1)) { drag.current = null; return; }
    if (!d.moved) {
      if (Math.abs(e.clientX - d.x) < DRAG_THRESHOLD) return;
      d.moved = true;
      try { n.setPointerCapture(d.id); } catch { /* the pointer has gone */ }
      setDragging(true);
    }
    e.preventDefault();
    n.scrollLeft = d.sl - (e.clientX - d.x);
  }

  function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    if (d.moved) {
      suppressClick.current = true;
      try { scroller.current?.releasePointerCapture(d.id); } catch { /* already released */ }
      setDragging(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const n = scroller.current;
    if (!n) return;
    e.preventDefault();
    navMonth.current = null; navCheck.current = null;
    n.scrollLeft += (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 7 : 1) * layout.colW;
  }

  function onClick(e: React.MouseEvent<HTMLDivElement>) {
    if (suppressClick.current) { suppressClick.current = false; return; }
    const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-day]");
    const d = cell?.dataset.day;
    if (d) setSel((s) => (s === d ? null : d));
  }

  const selText = sel && sel >= from && sel <= to ? describeDay(sel, people, names, byCell, closed, open, counts, minCover) : "";

  return (
    <>
      <div className="card-head">
        <div className="month-nav">
          <button type="button" className="icon-btn" onClick={() => nav(-1)} aria-label="Previous month">‹</button>
          <h2 id="month-title" className="display" style={{ fontSize: 22, minWidth: 170, textAlign: "center" }}>{formatMonth(month)}</h2>
          <button type="button" className="icon-btn" onClick={() => nav(1)} aria-label="Next month">›</button>
          <button type="button" className="btn" onClick={goToday}>Today</button>
        </div>
        {props.aside}
      </div>
      {props.children}

      <div
        ref={scroller}
        className={`table-box strip${dragging ? " dragging" : ""}`}
        tabIndex={0}
        role="region"
        aria-label="Team calendar. Drag, swipe or use the left and right arrow keys to move through the days."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        onClick={onClick}
      >
        <table className="cal strip-cal" style={{ width: layout.personW + days.length * layout.colW }}>
          <caption className="sr-only">Who is off, {formatShort(from)} to {formatShort(to)}</caption>
          <colgroup>
            <col style={{ width: layout.personW }} />
            {days.map((d) => <col key={d} style={{ width: layout.colW }} />)}
          </colgroup>
          <thead>
            <tr className="mon-row">
              <th scope="col" rowSpan={2} className="who">Person</th>
              {days.map((d) => (
                <th key={d} className={d.endsWith("-01") ? "m1" : undefined} aria-hidden="true">
                  {d.endsWith("-01") ? SHORT_MONTH[Number(d.slice(5, 7)) - 1] : ""}
                </th>
              ))}
            </tr>
            <tr>
              {days.map((d) => {
                const cls = [d === today ? "today" : isoWeekday(d) > 5 ? "wkend" : "", d.endsWith("-01") ? "m1" : "", d === sel ? "sel" : ""].join(" ").trim();
                return (
                  <th scope="col" key={d} data-day={d} className={cls || undefined} aria-label={formatShort(d)}>
                    <span>{WEEKDAY_LETTER[isoWeekday(d)]}</span>{Number(d.slice(8))}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const left = props.daysLeft(p);
              return (
                <tr key={p.id}>
                  <th scope="row" className="who">
                    <strong>{names.get(p.id)}</strong>
                    {left && <span className="muted">{left}</span>}
                  </th>
                  {days.map((d) => <Cell key={d} p={p} d={d} items={byCell.get(`${p.id}|${d}`)} closed={closed.get(d)} open={open.get(d)} />)}
                </tr>
              );
            })}
            <tr className="count-row">
              <th scope="row" className="who"><strong>In that day</strong></th>
              {days.map((d) => {
                const n = counts.get(d);
                const cls = [n != null && n < minCover ? "under" : "", d.endsWith("-01") ? "m1" : ""].join(" ").trim();
                return <td key={d} data-day={d} className={cls || undefined}>{n == null ? "" : formatDays(n)}</td>;
              })}
            </tr>
          </tbody>
        </table>
      </div>

      <div className="strip-foot">
        <p aria-live="polite">{selText}</p>
        <span role="status" className="muted small">{props.loading ? "Loading more days…" : ""}</span>
      </div>
    </>
  );
}

export function describeCell(items: CalendarEntry[]): { cls: string; text: string } {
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
  const m1 = d.endsWith("-01") ? "m1" : "";
  if (!employedOn(p, d)) return <td data-day={d} className={`out ${m1}`.trim()} />;
  if (isoWeekday(d) > 5) return <td data-day={d} className={`wkend ${m1}`.trim()} />;
  if (closed) return <td data-day={d} className={`closed ${m1}`.trim()} title={`Warehouse closed: ${closed}`}><span className="sr-only">Closed</span></td>;
  if (items && items.length) {
    const c = describeCell(items);
    return <td data-day={d} className={m1 || undefined} title={c.text}><span className={`blob ${c.cls}`}><span className="sr-only">{c.text}</span></span></td>;
  }
  if (open) return <td data-day={d} className={m1 || undefined} title={`${open}: open as normal`}><span className="bh">BH</span></td>;
  return <td data-day={d} className={m1 || undefined} />;
}

/** "Thursday 24 December 2026 · Chris: Holiday; Paul: Holiday, afternoon · 1.5 in, under the minimum" */
function describeDay(d: ISODate, people: Person[], names: Map<string, string>, byCell: Map<string, CalendarEntry[]>,
  closed: Map<string, string>, open: Map<string, string>, counts: Map<string, number | null>, minCover: number): string {
  const when = formatLong(d);
  if (isoWeekday(d) > 5) return `${when} · Weekend`;
  if (closed.has(d)) return `${when} · Warehouse closed: ${closed.get(d)}`;
  const off = people.flatMap((p) => {
    const items = byCell.get(`${p.id}|${d}`);
    return items?.length ? [`${names.get(p.id)}: ${describeCell(items).text}`] : [];
  });
  const n = counts.get(d) ?? 0;
  return [
    when,
    open.has(d) ? `${open.get(d)} (open)` : null,
    off.length ? off.join("; ") : "Everyone in",
    `${formatDays(n)} in${n < minCover ? ", under the minimum" : ""}`,
  ].filter(Boolean).join(" · ");
}
