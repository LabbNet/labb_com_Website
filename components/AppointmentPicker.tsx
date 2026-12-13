"use client";

import { useState } from "react";
import { SlotPicker } from "@/components/SlotPicker";

// "Schedule an appointment" on a CPP member's quote: pick the kind of appointment, then a time the
// member is free (open times differ by length, so each kind has its own list).
export function AppointmentPicker({ quoteId, kinds }: { quoteId: string; kinds: { value: string; label: string; minutes: number; slots: string[] }[] }) {
  const [kind, setKind] = useState(kinds[1]?.value ?? kinds[0].value);
  const k = kinds.find((x) => x.value === kind) ?? kinds[0];
  return (
    <form action="/api/members/sales-quotes" method="post" className="appt-form">
      <input type="hidden" name="action" value="appt" />
      <input type="hidden" name="quote" value={quoteId} />
      <input type="hidden" name="kind" value={k.value} />
      <fieldset className="appt-kinds">
        <legend>Type of appointment</legend>
        {kinds.map((x) => (
          <button key={x.value} type="button" className={`btn btn-sm ${x.value === k.value ? "btn-primary" : "btn-outline-dark"}`} aria-pressed={x.value === k.value} onClick={() => setKind(x.value)}>
            {x.label} · {x.minutes} min
          </button>
        ))}
      </fieldset>
      {k.slots.length ? (
        <SlotPicker key={k.value} slots={k.slots} submitLabel="Book this time">
          <div className="field" style={{ marginTop: 12 }}>
            <label htmlFor="appt-note">Note to the prospect (optional)</label>
            <textarea id="appt-note" name="note" rows={2} maxLength={1000} />
          </div>
        </SlotPicker>
      ) : <p className="fine" style={{ textAlign: "left" }}>No open {k.minutes} minute times in your meeting hours. Add hours on <a href="/members/calendar">My calendar</a>.</p>}
    </form>
  );
}
