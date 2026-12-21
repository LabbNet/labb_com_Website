"use client";

import { useState } from "react";

type Opt = { value: string; label: string };

// One form to start a CPP quote: pick a client from My leads, or add a new client in the same step.
export function StartQuoteForm({ clients, segments, kinds }: { clients: Opt[]; segments: Opt[]; kinds: Opt[] }) {
  const [lead, setLead] = useState(clients.length ? "" : "new");
  const isNew = lead === "new";
  return (
    <form action="/api/members/sales-quotes" method="post" className="sq-start">
      <input type="hidden" name="action" value="create" />
      <div className="sq-row">
        <div className="field">
          <label htmlFor="sq-lead">Client<span className="req">*</span></label>
          <select id="sq-lead" name="lead" required value={lead} onChange={(e) => setLead(e.target.value)}>
            <option value="" disabled>Choose a client</option>
            <option value="new">+ Add a new client</option>
            {clients.length > 0 && (
              <optgroup label="My leads">
                {clients.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </optgroup>
            )}
          </select>
        </div>
        <div className="field">
          <label htmlFor="sq-kind">Quote type</label>
          <select id="sq-kind" name="kind" defaultValue="employer">{kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select>
        </div>
      </div>
      {isNew && (
        <fieldset className="sq-new">
          <legend>New client</legend>
          <div className="mq-clientform">
            <div className="field"><label htmlFor="nc-co">Company<span className="req">*</span></label><input id="nc-co" name="company" required maxLength={160} autoFocus={clients.length > 0} /></div>
            <div className="field"><label htmlFor="nc-seg">Type of client<span className="req">*</span></label>
              <select id="nc-seg" name="segment" required defaultValue="">
                <option value="" disabled>Choose one</option>
                {segments.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select></div>
            <div className="field"><label htmlFor="nc-fn">Contact first name<span className="req">*</span></label><input id="nc-fn" name="first_name" required maxLength={80} /></div>
            <div className="field"><label htmlFor="nc-ln">Last name</label><input id="nc-ln" name="last_name" maxLength={80} /></div>
            <div className="field"><label htmlFor="nc-em">Email<span className="req">*</span></label><input id="nc-em" name="email" type="email" required maxLength={200} /></div>
            <div className="field"><label htmlFor="nc-ph">Phone</label><input id="nc-ph" name="phone" type="tel" maxLength={30} /></div>
          </div>
          <p className="fine" style={{ textAlign: "left", margin: "8px 0 0" }}>The new client is added to My leads and the quote opens for them.</p>
        </fieldset>
      )}
      <button className="btn btn-primary" type="submit">{isNew ? "Add client and start the quote" : "Start a quote"}</button>
    </form>
  );
}
