"use client";

import { useState } from "react";

// Terminate a member's CPP contract and email them an editable termination notice.
export function TerminateCpp({ id, name, email, subject, body }: { id: string; name: string; email: string; subject: string; body: string }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return <button type="button" className="btn btn-outline-dark" style={{ color: "var(--red)", borderColor: "var(--red)" }} onClick={() => setOpen(true)}>Terminate CPP contract</button>;
  }
  return (
    <form action="/api/admin/members/cpp" method="post" style={{ marginTop: 8 }}
      onSubmit={(e) => { if (!confirm(`Terminate ${name}'s CPP contract and email the notice to ${email}?`)) e.preventDefault(); }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value="terminate" />
      <div className="field">
        <label>To</label>
        <input value={email} readOnly />
      </div>
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="t-subject">Subject</label>
        <input id="t-subject" name="subject" defaultValue={subject} maxLength={200} required />
      </div>
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="t-body">Message</label>
        <textarea id="t-body" name="body" defaultValue={body} rows={12} maxLength={6000} required />
      </div>
      <p className="form-sub" style={{ margin: "10px 0 12px" }}>Edit the email as needed. Terminating sets the CPP status to Terminated and disables their login (and any reps under them), which ends their CPP access and takes them off CPP emails. Their record, contracts and history stay.</p>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <button type="submit" className="btn btn-primary" style={{ background: "var(--red)", borderColor: "var(--red)" }}>Terminate and send email</button>
        <button type="button" className="linkish" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
