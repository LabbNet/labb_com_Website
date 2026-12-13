"use client";
import { useEffect, useRef, useState } from "react";

// Super read admins: drag on the week calendar to pick a block of time (one day, or the same hours across
// several days), then assign it to a reader or remove the shifts in it. Posts the same actions as the Readers page.
type Sel = { d0: number; d1: number; h0: number; h1: number }; // day columns and half-hour slots (0..48)
const STEP = 2; // slots per hour (30 minutes)

const clock = (slot: number) => {
  const m = (slot % (24 * STEP)) * (60 / STEP);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
const label = (slot: number) => {
  const m = (slot % (24 * STEP)) * (60 / STEP);
  const h = Math.floor(m / 60), mm = m % 60;
  return `${h % 12 === 0 ? 12 : h % 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
};
const dayLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

export function ReadsWeekSelect({ days, team, back, hour, children }: {
  days: string[]; team: { id: string; name: string }[]; back: string; hour: number; children: React.ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ day: number; slot: number } | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  // Which day column and half-hour slot a pointer is over.
  const at = (x: number, y: number) => {
    const cols = [...(wrap.current?.querySelectorAll<HTMLElement>(".rd-col") ?? [])];
    let day = cols.findIndex((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; });
    if (day === -1 && cols.length) day = x < cols[0].getBoundingClientRect().left ? 0 : cols.length - 1;
    const r = cols[Math.max(day, 0)]?.getBoundingClientRect();
    if (!r) return null;
    const slot = Math.min(24 * STEP - 1, Math.max(0, Math.floor(((y - r.top) / hour) * STEP)));
    return { day, slot };
  };
  const update = (p: { day: number; slot: number }) => {
    const a = anchor.current!;
    setSel({ d0: Math.min(a.day, p.day), d1: Math.max(a.day, p.day), h0: Math.min(a.slot, p.slot), h1: Math.max(a.slot, p.slot) + 1 });
  };

  // The highlighted rectangle, measured from the day columns.
  useEffect(() => {
    if (!sel || !wrap.current) { setBox(null); return; }
    const cols = [...wrap.current.querySelectorAll<HTMLElement>(".rd-col")];
    const w = wrap.current.getBoundingClientRect();
    const a = cols[sel.d0]?.getBoundingClientRect(), b = cols[sel.d1]?.getBoundingClientRect();
    if (!a || !b) return;
    setBox({ left: a.left - w.left, width: b.right - a.left, top: a.top - w.top + (sel.h0 / STEP) * hour, height: ((sel.h1 - sel.h0) / STEP) * hour });
  }, [sel, hour]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setSel(null); setOpen(false); } };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || !(e.target as HTMLElement).closest(".rd-col")) return;
    const p = at(e.clientX, e.clientY);
    if (!p) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    anchor.current = p;
    setOpen(false);
    update(p);
  };
  const move = (e: React.PointerEvent) => {
    if (!anchor.current) return;
    const p = at(e.clientX, e.clientY);
    if (p) update(p);
  };
  const up = () => {
    if (!anchor.current) return;
    anchor.current = null;
    setOpen(true);
  };

  const nDays = sel ? sel.d1 - sel.d0 + 1 : 0;
  const hours = sel ? (sel.h1 - sel.h0) / STEP : 0;
  return (
    <div className="rd-select" ref={wrap} onPointerDown={down} onPointerMove={move} onPointerUp={up}>
      {children}
      {box && <div className="rd-sel-box" style={box} aria-hidden="true" />}
      {sel && open && box && (
        <form action="/api/reads" method="post" className="hero-card rd-sel-pop" style={{ top: box.top + box.height + 6, left: Math.max(0, Math.min(box.left, (wrap.current?.clientWidth ?? 600) - 300)) }}
          onPointerDown={(e) => e.stopPropagation()}>
          <input type="hidden" name="back" value={back} />
          <input type="hidden" name="from" value={days[sel.d0]} />
          <input type="hidden" name="to" value={days[sel.d1]} />
          {Array.from({ length: nDays }, (_, i) => <input key={i} type="hidden" name="days" value={sel.d0 + i} />)}
          <input type="hidden" name="start" value={clock(sel.h0)} />
          <input type="hidden" name="end" value={clock(sel.h1)} />
          <strong>{nDays === 1 ? dayLabel(days[sel.d0]) : `${dayLabel(days[sel.d0])} to ${dayLabel(days[sel.d1])}`}</strong>
          <span className="fine">{label(sel.h0)} to {label(sel.h1)} · {hours} h{nDays > 1 ? ` each day (${nDays} shifts)` : ""}</span>
          <label>Reader
            <select name="member" defaultValue="" autoFocus>
              <option value="">All readers (for Remove)</option>
              {team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label>Note (optional) <input name="note" maxLength={300} /></label>
          <span className="fine">Remove takes off every shift that overlaps this time, for the chosen reader or everyone.</span>
          <div className="rd-sel-actions">
            <button className="btn btn-primary btn-sm" type="submit" name="action" value="assign">Assign</button>
            <button className="btn btn-outline-dark btn-sm" type="submit" name="action" value="clear">Remove shifts</button>
            <button className="linkish" type="button" onClick={() => { setSel(null); setOpen(false); }}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
