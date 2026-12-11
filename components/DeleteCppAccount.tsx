"use client";

import { useState } from "react";

// Delete a CPP account. Asks whether to email the member a removal notice and, if so, the reason.
type Reason = "no-contract" | "non-payment" | "both";
const REASON_LABEL: Record<Reason, string> = {
  "no-contract": "No contract",
  "non-payment": "Non-payment",
  both: "Both (no contract and non-payment)",
};

export function DeleteCppAccount({ id, name, email }: { id: string; name: string; email: string }) {
  const [step, setStep] = useState<"idle" | "notify" | "reason" | "confirm">("idle");
  const [notify, setNotify] = useState<boolean | null>(null);
  const [reason, setReason] = useState<Reason | null>(null);
  const reset = () => { setStep("idle"); setNotify(null); setReason(null); };

  if (step === "idle") {
    return <button type="button" className="btn btn-outline-dark" style={{ color: "var(--red)", borderColor: "var(--red)" }} onClick={() => setStep("notify")}>Delete CPP account</button>;
  }

  return (
    <div style={{ marginTop: 8 }}>
      {step === "notify" && (
        <>
          <p style={{ margin: "0 0 12px" }}><strong>Send an email notice to {name} ({email}) letting them know they were removed from the CPP?</strong></p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" onClick={() => { setNotify(true); setStep("reason"); }}>Yes, send a notice</button>
            <button type="button" className="btn btn-outline-dark" onClick={() => { setNotify(false); setStep("confirm"); }}>No email</button>
            <button type="button" className="linkish" onClick={reset}>Cancel</button>
          </div>
        </>
      )}

      {step === "reason" && (
        <>
          <p style={{ margin: "0 0 12px" }}><strong>Why are they being removed?</strong></p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {(Object.keys(REASON_LABEL) as Reason[]).map((r) => (
              <button key={r} type="button" className="btn btn-outline-dark" onClick={() => { setReason(r); setStep("confirm"); }}>{REASON_LABEL[r]}</button>
            ))}
            <button type="button" className="linkish" onClick={reset}>Cancel</button>
          </div>
        </>
      )}

      {step === "confirm" && (
        <form action="/api/admin/members/cpp" method="post">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="action" value="delete-account" />
          <input type="hidden" name="notify" value={notify ? "yes" : "no"} />
          <input type="hidden" name="reason" value={reason ?? ""} />
          <p style={{ margin: "0 0 6px" }}><strong>Delete {name}&apos;s CPP account permanently?</strong></p>
          <p className="form-sub" style={{ margin: "0 0 12px" }}>
            {notify ? `A removal notice (reason: ${REASON_LABEL[reason as Reason].toLowerCase()}) will be emailed to ${email}. ` : "No email will be sent. "}
            This removes their login, CPP record, contracts on file and history, and takes them off the CPP email list. It can&apos;t be undone.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="submit" className="btn btn-primary" style={{ background: "var(--red)", borderColor: "var(--red)" }}>Delete account</button>
            <button type="button" className="linkish" onClick={reset}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
