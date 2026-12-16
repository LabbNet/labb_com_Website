"use client";
import { useState } from "react";

export type BoardCard = {
  id: string; name: string; company: string | null; email: string; segment: string; received: string;
  updatedDays: number; meeting: string | null; source: string | null; lpp?: boolean;
};
type Lane = { value: string; label: string };

// Swim lanes for Labb leads. Drag a card to another lane (or use its menu) to change the lead's status.
export function LeadBoard({ lanes, cards: initial, endpoint = "/api/admin/leads/board", hrefBase = "/admin/leads/" }: {
  lanes: Lane[]; cards: (BoardCard & { status: string })[]; endpoint?: string; hrefBase?: string;
}) {
  const [cards, setCards] = useState(initial);
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function move(id: string, status: string) {
    const card = cards.find((c) => c.id === id);
    if (!card || card.status === status) return;
    const before = card.status;
    setCards((cs) => cs.map((c) => (c.id === id ? { ...c, status, updatedDays: 0 } : c)));
    setError(null);
    const r = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, status }) }).catch(() => null);
    if (!r || !r.ok) {
      const msg = r ? ((await r.json().catch(() => ({}))) as { error?: string }).error : null;
      setCards((cs) => cs.map((c) => (c.id === id ? { ...c, status: before } : c)));
      setError(msg || "That move didn't save. Try again.");
    }
  }

  return (
    <>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="lb-board">
        {lanes.map((lane) => {
          const list = cards.filter((c) => c.status === lane.value);
          return (
            <section
              key={lane.value}
              className={`lb-lane lb-${lane.value}${over === lane.value ? " lb-over" : ""}`}
              aria-label={`${lane.label}, ${list.length} leads`}
              onDragOver={(e) => { e.preventDefault(); setOver(lane.value); }}
              onDragLeave={() => setOver((o) => (o === lane.value ? null : o))}
              onDrop={(e) => { e.preventDefault(); setOver(null); move(e.dataTransfer.getData("text/plain"), lane.value); }}
            >
              <header className="lb-head"><strong>{lane.label}</strong><span>{list.length}</span></header>
              <div className="lb-cards">
                {list.map((c) => (
                  <article key={c.id} className="lb-card" draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", c.id)}>
                    <a href={`${hrefBase}${c.id}`} className="lb-name">{c.name}</a>
                    {c.lpp && <span className="lpp-tag" title="Labb Premier Partner Program request">Premier Partner</span>}
                    {c.company && c.company !== c.name && <span className="lb-co">{c.company}</span>}
                    <span className="lb-meta">{c.segment}{c.source ? ` · ${c.source}` : ""}</span>
                    {c.meeting && <span className="lb-mtg">Call {c.meeting}</span>}
                    <span className="lb-meta">Received {c.received} · {c.updatedDays === 0 ? "updated today" : `updated ${c.updatedDays}d ago`}</span>
                    <label className="sr-only" htmlFor={`lb-${c.id}`}>Move {c.name} to</label>
                    <select id={`lb-${c.id}`} className="lb-move" value={c.status} onChange={(e) => move(c.id, e.target.value)}>
                      {lanes.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                    </select>
                  </article>
                ))}
                {!list.length && <p className="lb-empty">Drop a lead here</p>}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
