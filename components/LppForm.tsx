"use client";

import { useEffect, useRef, useState } from "react";

const LOCATION = ["Drug testing clinic", "Collection site", "Not sure yet"];
const OPENING = ["Within 3 months", "3 to 6 months", "6 to 12 months", "More than 12 months", "Already open"];
const STAGE = ["Just exploring the idea", "Business plan in progress", "Location secured", "Build-out underway"];

// Labb Premier Partner Program lead form: two steps, saved as its own lead type ("lpp") so these requests stand out.
export function LppForm() {
  const started = useRef(Date.now());
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [sending, setSending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [utm, setUtm] = useState<Record<string, string>>({});
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const u: Record<string, string> = {};
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid"].forEach((k) => {
      const v = p.get(k) || sessionStorage.getItem(k);
      if (v) u[k] = v;
    });
    setUtm(u);
  }, []);

  const val = (n: string) => String(new FormData(form.current!).get(n) ?? "").trim();

  function next() {
    const e: Record<string, string> = {};
    if (!val("firstName")) e.firstName = "Enter your first name.";
    if (!val("lastName")) e.lastName = "Enter your last name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val("email"))) e.email = "Enter a valid email address, like name@company.com.";
    if (val("phone") && val("phone").replace(/\D/g, "").length < 10) e.phone = "Enter a 10 digit phone number.";
    setErrors(e);
    if (!Object.keys(e).length) setStep(2);
  }

  async function onSubmit(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (step === 1) return next();
    setError("");
    const e: Record<string, string> = {};
    if (!val("locationType")) e.locationType = "Choose what you're planning to open.";
    if (!val("city")) e.city = "Enter your city.";
    if (!val("state")) e.state = "Enter your state.";
    if (!val("plannedOpening")) e.plannedOpening = "Choose when you plan to open.";
    setErrors(e);
    if (Object.keys(e).length) return;
    setSending(true);
    const body = {
      type: "lpp",
      segment: "collection-site",
      firstName: val("firstName"),
      lastName: val("lastName"),
      email: val("email"),
      phone: val("phone"),
      company: val("company"),
      city: val("city"),
      state: val("state"),
      message: val("message"),
      details: { source: "Labb Premier Partner Program", locationType: val("locationType"), plannedOpening: val("plannedOpening"), planStage: val("planStage") || undefined },
      website: val("website"),
      page: window.location.pathname,
      referrer: document.referrer,
      utm,
      elapsed: Date.now() - started.current,
    };
    try {
      const res = await fetch("/api/lead", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      if (res.status === 422) {
        setErrors(data.errors || {});
        if (data.errors?.firstName || data.errors?.lastName || data.errors?.email || data.errors?.phone) setStep(1);
        setSending(false);
        return;
      }
      if (!res.ok) throw new Error(data.error);
      (window as unknown as { dataLayer?: unknown[] }).dataLayer?.push({ event: "generate_lead", lead_type: "lpp" });
      setStep(3);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Something went wrong. Please call (877) 868-9967.");
      setSending(false);
    }
  }

  const err = (n: string) => errors[n] && <span className="err" role="alert">{errors[n]}</span>;
  const field = (name: string, label: string, o: { type?: string; required?: boolean; auto?: string; hint?: string } = {}) => (
    <div className="field" data-error={errors[name] ? "" : undefined}>
      <label htmlFor={`lpp-${name}`}>{label}{o.required ? <span className="req" aria-hidden="true">*</span> : o.hint ? <span className="lpp-opt"> ({o.hint})</span> : null}</label>
      <input id={`lpp-${name}`} name={name} type={o.type || "text"} autoComplete={o.auto} maxLength={160} aria-invalid={errors[name] ? true : undefined} />
      {err(name)}
    </div>
  );
  const select = (name: string, label: string, options: string[], required = true) => (
    <div className="field" data-error={errors[name] ? "" : undefined}>
      <label htmlFor={`lpp-${name}`}>{label}{required && <span className="req" aria-hidden="true">*</span>}</label>
      <select id={`lpp-${name}`} name={name} defaultValue="" aria-invalid={errors[name] ? true : undefined}>
        <option value="">Select one</option>
        {options.map((o) => <option key={o}>{o}</option>)}
      </select>
      {err(name)}
    </div>
  );

  if (step === 3) {
    return (
      <div className="lpp-form-card lpp-done" role="status">
        <span className="lpp-done-check" aria-hidden="true">✓</span>
        <h3>Thanks, we&apos;ve got it.</h3>
        <p>A Labb team member will reach out shortly to schedule your consultation and share full program details.</p>
      </div>
    );
  }

  return (
    <form ref={form} className="lpp-form-card" onSubmit={onSubmit} noValidate>
      <div className="lpp-progress" aria-hidden="true"><span className="on" /><span className={step === 2 ? "on" : ""} /></div>
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hp" aria-hidden="true" />
      <div hidden={step !== 1}>
        <p className="lpp-step-label">Step 1 of 2</p>
        <h3>Your contact details</h3>
        <div className="lpp-row">
          {field("firstName", "First name", { required: true, auto: "given-name" })}
          {field("lastName", "Last name", { required: true, auto: "family-name" })}
        </div>
        {field("email", "Email", { type: "email", required: true, auto: "email" })}
        {field("phone", "Phone", { type: "tel", auto: "tel", hint: "optional" })}
        {field("company", "Business name", { auto: "organization", hint: "if you have one" })}
        <div className="lpp-actions"><span /><button type="button" className="btn btn-primary" onClick={next}>Next</button></div>
      </div>
      <div hidden={step !== 2}>
        <p className="lpp-step-label">Step 2 of 2</p>
        <h3>Your plans</h3>
        {select("locationType", "What are you planning to open?", LOCATION)}
        <div className="lpp-row">
          {field("city", "City", { required: true, auto: "address-level2" })}
          {field("state", "State", { required: true, auto: "address-level1" })}
        </div>
        {select("plannedOpening", "Planned opening", OPENING)}
        {select("planStage", "Where are you in the process?", STAGE, false)}
        <div className="field">
          <label htmlFor="lpp-message">How can Labb help?<span className="lpp-opt"> (optional)</span></label>
          <textarea id="lpp-message" name="message" rows={4} maxLength={3000} />
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="lpp-actions">
          <button type="button" className="btn btn-outline-dark" onClick={() => setStep(1)}>Back</button>
          <button type="submit" className="btn btn-primary" disabled={sending}>{sending ? "Sending..." : "Contact Labb"}</button>
        </div>
      </div>
      <p className="fine" style={{ textAlign: "left", marginTop: 14 }}>By submitting, you agree to be contacted by Labb about the Labb Premier Partner Program.</p>
    </form>
  );
}
