"use client";

import { useState } from "react";

// Merge another CPP account into this one (the account whose page this is stays).
type Option = { id: string; label: string };

export function MergeCppAccount({ id, name, options }: { id: string; name: string; options: Option[] }) {
  const [from, setFrom] = useState("");
  const [confirm, setConfirm] = useState(false);
  const picked = options.find((o) => o.id === from);

  return (
    <form action="/api/admin/members/cpp" method="post">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value="merge" />
      <input type="hidden" name="from" value={from} />
      {!confirm ? (
        <div className="fields" style={{ gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "end" }}>
          <div className="field">
            <label htmlFor="merge-from">Account to merge into {name}</label>
            <select id="merge-from" value={from} onChange={(e) => setFrom(e.target.value)}>
              <option value="">Choose an account</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          <button type="button" className="btn btn-outline-dark" disabled={!from} onClick={() => setConfirm(true)}>Merge</button>
        </div>
      ) : (
        <>
          <p style={{ margin: "0 0 6px" }}><strong>Merge {picked?.label} into {name}?</strong></p>
          <p className="form-sub" style={{ margin: "0 0 12px" }}>
            Its contracts, signing requests, history, leads, quotes, requests, course enrollments and sales reps move to {name}. Empty details here
            are filled from it. Then its login is deleted. This can&apos;t be undone.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="submit" className="btn btn-primary">Merge accounts</button>
            <button type="button" className="linkish" onClick={() => setConfirm(false)}>Cancel</button>
          </div>
        </>
      )}
    </form>
  );
}
