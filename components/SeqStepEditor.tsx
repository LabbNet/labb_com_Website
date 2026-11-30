"use client";
import { useMemo, useState } from "react";
import { emailShell, fill, renderBody, type SeqVars } from "@/lib/seqRender";

type Step = { id: number; kind: string; day: number; subject: string; preheader: string | null; body: string };

// One email in a sequence: edit it on the left, see exactly what the reader gets on the right.
export function SeqStepEditor({ slug, step, n, varsBy, footer, logo, canDelete }: {
  slug: string; step: Step; n: number; varsBy: Record<string, SeqVars>; footer: string; logo: string; canDelete: boolean;
}) {
  const [subject, setSubject] = useState(step.subject);
  const [pre, setPre] = useState(step.preheader || "");
  const [body, setBody] = useState(step.body);
  const [day, setDay] = useState(step.day);
  const [ind, setInd] = useState(Object.keys(varsBy)[0]);
  const v = varsBy[ind];
  const html = useMemo(() => emailShell({ subject: fill(subject, v), preheader: pre ? fill(pre, v) : null, body: renderBody(body, v), footer, logo }), [subject, pre, body, v, footer, logo]);
  const dirty = subject !== step.subject || pre !== (step.preheader || "") || body !== step.body || day !== step.day;
  const email = step.kind === "email";
  const title = email ? `Email ${n}` : step.kind === "thanks-download" ? "Thank-you: downloaded a guidebook" : "Thank-you: requested a quote";

  return (
    <div className="hero-card seq-step" id={`step-${step.id}`}>
      <div className="seq-step-head">
        <h3>{title}{email && <span className="seq-day">Day {day}</span>}</h3>
        {!email && <p className="fine">Sent once, in place of the remaining emails, when the person {step.kind === "thanks-download" ? "downloads a guidebook" : "requests a quote or sample"}.</p>}
      </div>
      <div className="seq-step-grid">
        <form action="/api/admin/sequences" method="post" className="seq-step-form">
          <input type="hidden" name="action" value="step-save" /><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={step.id} />
          {email && (
            <div className="field seq-dayf"><label htmlFor={`d-${step.id}`}>Send on day</label>
              <input id={`d-${step.id}`} name="day" type="number" min={0} max={365} value={day} onChange={(e) => setDay(Math.max(0, Number(e.target.value) || 0))} />
              <span className="fine">Days after each person starts. Sent at 1 PM Eastern on weekdays; weekend days move to Monday.</span>
            </div>
          )}
          <div className="field"><label htmlFor={`s-${step.id}`}>Subject</label><input id={`s-${step.id}`} name="subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} required /></div>
          <div className="field"><label htmlFor={`p-${step.id}`}>Preview text <span className="fine">(shown after the subject in the inbox)</span></label><input id={`p-${step.id}`} name="preheader" value={pre} onChange={(e) => setPre(e.target.value)} maxLength={200} /></div>
          <div className="field"><label htmlFor={`b-${step.id}`}>Message</label><textarea id={`b-${step.id}`} name="body" value={body} onChange={(e) => setBody(e.target.value)} rows={22} required /></div>
          <div className="seq-step-actions">
            <button className="btn btn-primary btn-sm" type="submit" disabled={!dirty}>{dirty ? "Save changes" : "Saved"}</button>
            {dirty && <button className="btn btn-outline-dark btn-sm" type="button" onClick={() => { setSubject(step.subject); setPre(step.preheader || ""); setBody(step.body); setDay(step.day); }}>Undo changes</button>}
          </div>
        </form>
        <div className="seq-step-preview">
          <div className="seq-prev-bar">
            <label className="fine">Preview as a reader with employer type{" "}
              <select value={ind} onChange={(e) => setInd(e.target.value)}>{Object.keys(varsBy).map((k) => <option key={k} value={k}>{k}</option>)}</select>
            </label>
          </div>
          <div className="seq-inbox"><strong>{fill(subject, v) || "(no subject)"}</strong> <span>{pre ? `— ${fill(pre, v)}` : ""}</span></div>
          <iframe title={`Preview of ${title}`} srcDoc={html} sandbox="" className="seq-frame" />
          <div className="seq-step-actions">
            <form action="/api/admin/sequences" method="post">
              <input type="hidden" name="action" value="test" /><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={step.id} />
              <input type="hidden" name="industry" value={ind === "Not known (default)" ? "" : ind} />
              <button className="btn btn-outline-dark btn-sm" type="submit" title={dirty ? "Save first: the test uses the saved version" : undefined} disabled={dirty}>Send me a test</button>
            </form>
            {canDelete && (
              <form action="/api/admin/sequences" method="post" onSubmit={(e) => { if (!confirm(`Remove ${title}? Anyone who hasn't received it yet won't get it.`)) e.preventDefault(); }}>
                <input type="hidden" name="action" value="step-delete" /><input type="hidden" name="slug" value={slug} /><input type="hidden" name="id" value={step.id} />
                <button className="btn btn-outline-dark btn-sm" type="submit">Remove</button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
