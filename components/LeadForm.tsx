"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PRODUCTS, FORM_SEGMENTS, VOLUME, type Segment } from "@/lib/segments";
import { ConsultForm, type ConsultVariant } from "@/components/ConsultForm";

type Variant = "quote" | "sample" | "handbook" | "clinic" | "certification-waitlist" | "contact" | "early-access" | "demo";

type Props = {
  variant: Variant;
  title?: string;
  subtitle?: string;
  submitLabel?: string;
  resource?: string; // resource slug for gated downloads
  industry?: string;
  compact?: boolean;
  defaultMessage?: string;
  segment?: Segment; // set on segment pages so the visitor isn't asked again
  products?: string[]; // products pre-checked on product pages
  topic?: string; // the detail the visitor opened before asking to connect (slide-in form)
};

const INDUSTRY = ["Construction", "Manufacturing", "Logistics and warehousing", "Staffing", "Healthcare", "Hospitality", "Other"];

// Consultation forms ask about the visitor's program first, then where testing happens, then contact details.
const IMPROVE = ["Lower cost per test", "Faster results", "Fewer errors and disputed results", "Less paperwork", "Easier lab confirmations", "Compliance and documentation", "Grow my testing business", "Something else"];
// Only testing businesses grow a testing business; everyone else doesn't see that choice.
const GROW_SEGMENTS = ["tpa", "collection-site"];
const LOCATION = ["At a clinic or collection site", "In-house, at our location", "Both", "Not sure yet"];
const BACKGROUND = ["We use a background screening provider today", "We need background screening", "We want it combined with drug testing", "Not needed right now"];
const BACKGROUND_CLINIC = ["We offer background checks today", "We want to start offering background checks", "Not right now"];
const CONSULT: Variant[] = ["demo", "quote", "contact", "early-access", "clinic"];

// Consultation forms (full size) use the two-step ConsultForm; everything else is a single-step form.
export function LeadForm(props: Props) {
  if (CONSULT.includes(props.variant) && !props.compact) {
    const { variant, title, subtitle, submitLabel, industry, segment, products, topic, defaultMessage } = props;
    return <ConsultForm variant={variant as ConsultVariant} title={title} subtitle={subtitle} submitLabel={submitLabel} industry={industry} segment={segment} products={products} topic={topic ?? defaultMessage} />;
  }
  return <SingleStepForm {...props} />;
}

function SingleStepForm({ variant, title, subtitle, submitLabel, resource, industry, compact, defaultMessage, segment: fixedSegment, products: preChecked = [], topic }: Props) {
  const router = useRouter();
  const started = useRef(Date.now());
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [improveOther, setImproveOther] = useState(false);
  const [download, setDownload] = useState<string>();
  const [contactMe, setContactMe] = useState(false);
  const [utm, setUtm] = useState<Record<string, string>>({});
  const isClinicVariant = variant === "clinic";
  const [segment, setSegment] = useState<string>(fixedSegment || (isClinicVariant ? "collection-site" : industry ? "employer" : ""));

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const u: Record<string, string> = {};
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid"].forEach((k) => {
      const v = p.get(k) || sessionStorage.getItem(k);
      if (v) {
        u[k] = v;
        try { sessionStorage.setItem(k, v); } catch {}
      }
    });
    setUtm(u);
  }, []);

  const isGuidebook = variant === "handbook";
  const isWaitlist = variant === "certification-waitlist";
  const isClinic = variant === "clinic";
  const consult = CONSULT.includes(variant) && !compact;

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrors({});
    setError("");
    setState("sending");
    const fd = new FormData(e.currentTarget);
    const body: Record<string, unknown> = Object.fromEntries(fd.entries());
    body.newsletter = fd.get("newsletter") === "on";
    body.products = fd.getAll("products").length ? fd.getAll("products").map(String) : preChecked;
    body.segment = segment || undefined;
    const details: Record<string, string> = {};
    if (topic) details.topic = topic;
    const bg = String(fd.get("backgroundScreening") || "").trim();
    if (bg) details.backgroundScreening = bg;
    if (consult) {
      for (const k of ["currentProgram", "costPerTest", "testingLocation"]) {
        const v = String(fd.get(k) || "").trim();
        if (v) details[k] = v;
      }
      const other = String(fd.get("improveOther") || "").trim();
      const imp = fd.getAll("improve").map(String).filter((o) => o !== "Grow my testing business" || GROW_SEGMENTS.includes(segment)).map((o) => (o === "Something else" && other ? `Something else: ${other}` : o));
      if (imp.length) details.improve = imp.join(", ");
    }
    if (isGuidebook) details.contactRequest = fd.get("contactMe") === "on" ? "Yes: wants a Labb specialist to contact them" : "No: download only";
    if (Object.keys(details).length) body.details = details;
    body.type = variant;
    body.resource = resource;
    body.page = window.location.pathname;
    body.referrer = document.referrer;
    body.utm = utm;
    body.elapsed = Date.now() - started.current;
    if (industry && !body.industry) body.industry = industry;

    try {
      const res = await fetch("/api/lead", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      if (res.status === 422) {
        setErrors(data.errors || {});
        setState("idle");
        return;
      }
      if (!res.ok) throw new Error(data.error);
      // Analytics hook: fires only after a successful submission.
      (window as unknown as { dataLayer?: unknown[] }).dataLayer?.push({ event: "generate_lead", lead_type: variant, resource });
      if (isGuidebook && data.download) {
        setDownload(data.download);
        setState("done");
      } else if (isWaitlist) {
        setState("done");
      } else {
        router.push(`/thank-you?type=${variant}`);
      }
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Something went wrong. Please call (877) 868-9967.");
      setState("idle");
    }
  }

  if (state === "done") {
    return (
      <div className="done" role="status">
        <div className="ok" aria-hidden="true">✓</div>
        {isGuidebook ? (
          <>
            <h2 className="form-title">Your download is ready</h2>
            <p className="form-sub">{contactMe ? "A Labb specialist will reach out to talk about your program." : "Save the PDF to keep it. No sales call unless you ask for one."}</p>
            <a className="btn btn-primary btn-block" href={download} target="_blank" rel="noopener">Open the PDF</a>
            {!contactMe && <p className="fine" style={{ marginTop: 14 }}>Have a question now? <a href="/ask">Ask Labb</a>.</p>}
          </>
        ) : (
          <>
            <h2 className="form-title">You&apos;re on the list</h2>
            <p className="form-sub">We&apos;ll email you when enrollment opens.</p>
          </>
        )}
        <p className="fine">Questions? Call (877) 868-9967 or email info@labb.com.</p>
      </div>
    );
  }

  const f = (name: string, label: string, opts: { type?: string; required?: boolean; auto?: string; full?: boolean; placeholder?: string } = {}) => (
    <div className={`field${opts.full ? " full" : ""}`} data-error={errors[name] ? "" : undefined}>
      <label htmlFor={`f-${name}`}>
        {label}
        {opts.required && <span className="req" aria-hidden="true">*</span>}
      </label>
      <input
        id={`f-${name}`}
        name={name}
        type={opts.type || "text"}
        required={opts.required}
        autoComplete={opts.auto}
        placeholder={opts.placeholder}
        aria-invalid={errors[name] ? true : undefined}
        aria-describedby={errors[name] ? `e-${name}` : undefined}
      />
      {errors[name] && <span className="err" id={`e-${name}`}>{errors[name]}</span>}
    </div>
  );

  const select = (name: string, label: string, options: string[], required = false) => (
    <div className="field">
      <label htmlFor={`f-${name}`}>
        {label}
        {required && <span className="req" aria-hidden="true">*</span>}
      </label>
      <select id={`f-${name}`} name={name} required={required} defaultValue="">
        <option value="" disabled>Select one</option>
        {options.map((o) => <option key={o}>{o}</option>)}
      </select>
    </div>
  );

  // Background screening: do they use it, need it, or offer it (clinics)?
  const bgField = (full: boolean) => (
    <div className={`field${full ? " full" : ""}`}>
      <label htmlFor="f-backgroundScreening">{isClinic ? "Do you offer background screening?" : "Do you use or need background screening?"}</label>
      <select id="f-backgroundScreening" name="backgroundScreening" defaultValue="">
        <option value="">Select one (optional)</option>
        {(isClinic ? BACKGROUND_CLINIC : BACKGROUND).map((o) => <option key={o}>{o}</option>)}
      </select>
    </div>
  );

  // Download forms (guidebooks, drug profiles): short, and clearly not a request for a sales call.
  if (isGuidebook) {
    return (
      <form onSubmit={onSubmit} aria-label={title || "Download form"} className="lead-form lead-download">
        <span className="form-kind"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg> Free download</span>
        {title && <h2 className="form-title">{title}</h2>}
        <p className="form-sub">{subtitle || "Your download link appears right away."} No sales call unless you ask for one.</p>
        <div className="fields">
          {f("firstName", "First name", { required: true, auto: "given-name" })}
          {f("lastName", "Last name", { required: true, auto: "family-name" })}
          {f("email", "Work email", { type: "email", required: true, auto: "email", full: true })}
          {f("company", "Company", { required: true, auto: "organization" })}
          {f("state", "State", { auto: "address-level1" })}
          {!fixedSegment && !industry && (
            <div className="field full" data-error={errors.segment ? "" : undefined}>
              <label htmlFor="f-segment">I am a<span className="req" aria-hidden="true">*</span></label>
              <select id="f-segment" name="segment" required value={segment} onChange={(e) => setSegment(e.target.value)}>
                <option value="" disabled>Select one</option>
                {FORM_SEGMENTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              {errors.segment && <span className="err">{errors.segment}</span>}
            </div>
          )}
          <label className="check full contact-opt"><input type="checkbox" name="contactMe" checked={contactMe} onChange={(e) => setContactMe(e.target.checked)} /> I&apos;d also like a Labb specialist to contact me</label>
          {contactMe && f("phone", "Phone", { type: "tel", required: true, auto: "tel-national", full: true })}
          <label className="check full"><input type="checkbox" name="newsletter" defaultChecked /> Send me The Labb Report</label>
          <div className="hp" aria-hidden="true">
            <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
          </div>
        </div>
        <button type="submit" className="btn btn-primary btn-block" style={{ marginTop: 18 }} disabled={state === "sending"}>
          {state === "sending" ? "Preparing..." : submitLabel || "Download now"}
        </button>
        {error && <p className="form-error" role="alert">{error}</p>}
        <p className="fine">We use your details to send the download{contactMe ? " and to contact you" : ""}. See our <a href="/privacy">privacy policy</a>.</p>
      </form>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate={false} aria-label={title || "Contact form"} className="lead-form lead-contact">
      {!isWaitlist && <span className="form-kind contact"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" /></svg> A Labb specialist will contact you</span>}
      {title && <h2 className="form-title">{title}</h2>}
      {subtitle && <p className="form-sub">{subtitle}</p>}
      <div className="fields">
        {consult ? (
          <>
            <h3 className="form-group full">Your current program</h3>
            {!fixedSegment && !isClinic && !industry && (
              <div className="field full" data-error={errors.segment ? "" : undefined}>
                <label htmlFor="f-segment">I am a<span className="req" aria-hidden="true">*</span></label>
                <select id="f-segment" name="segment" required value={segment} onChange={(e) => setSegment(e.target.value)}>
                  <option value="" disabled>Select one</option>
                  {FORM_SEGMENTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                {errors.segment && <span className="err">{errors.segment}</span>}
              </div>
            )}
            {!isWaitlist && !industry && !isClinic && !compact && segment === "employer" && select("industry", "Industry", INDUSTRY)}
            <div className="field full">
              <label htmlFor="f-currentProgram">How do you test today?</label>
              <textarea id="f-currentProgram" name="currentProgram" placeholder={isClinic ? "Kits you use, how you read them, how you confirm" : "Who collects, which tests you use, how results reach you"} />
            </div>
            <fieldset className="field full check-grid">
              <legend>What would you like to improve?</legend>
              {IMPROVE.filter((o) => o !== "Grow my testing business" || GROW_SEGMENTS.includes(segment)).map((o) => (
                <label key={o}><input type="checkbox" name="improve" value={o} onChange={o === "Something else" ? (e) => setImproveOther(e.target.checked) : undefined} /> {o}</label>
              ))}
            </fieldset>
            {improveOther && (
              <div className="field full">
                <label htmlFor="f-improveOther">What else would you like to improve?</label>
                <input id="f-improveOther" name="improveOther" maxLength={300} autoFocus />
              </div>
            )}
            <div className="field">
              <label htmlFor="f-costPerTest">Current cost per test</label>
              <input id="f-costPerTest" name="costPerTest" inputMode="decimal" placeholder="$45 or not sure" />
            </div>
            {select("volume", isClinic ? "Tests per month at your site" : "Tests per month", VOLUME, true)}
            {bgField(true)}
            {!isClinic && (
              <>
                <h3 className="form-group full">Where will testing happen?</h3>
                <fieldset className="field full radios">
                  <legend className="visually-hidden">Where will testing happen?</legend>
                  {LOCATION.map((o, i) => <label key={o}><input type="radio" name="testingLocation" value={o} required={i === 0} /> {o}</label>)}
                </fieldset>
              </>
            )}
            <h3 className="form-group full">About you</h3>
            {f("firstName", "First name", { required: true, auto: "given-name" })}
            {f("lastName", "Last name", { required: true, auto: "family-name" })}
            {f("email", "Work email", { type: "email", required: true, auto: "email" })}
            {f("phone", "Phone", { type: "tel", required: true, auto: "tel-national" })}
            {f("company", isClinic ? "Clinic name" : "Company", { required: true, auto: "organization" })}
            {f("state", "State", { auto: "address-level1" })}
          </>
        ) : (
          <>
        {f("firstName", "First name", { required: true, auto: "given-name" })}
        {f("lastName", "Last name", { required: true, auto: "family-name" })}
        {f("email", "Work email", { type: "email", required: true, auto: "email" })}
        {!isWaitlist && f("phone", "Phone", { type: "tel", required: true, auto: "tel-national" })}
        {!isWaitlist && f("company", isClinic ? "Clinic name" : "Company", { required: true, auto: "organization", full: compact })}
        {!compact && !isWaitlist && f("state", "State", { auto: "address-level1" })}
        {!fixedSegment && !isClinic && !industry && (
          <div className="field full" data-error={errors.segment ? "" : undefined}>
            <label htmlFor="f-segment">I am a<span className="req" aria-hidden="true">*</span></label>
            <select id="f-segment" name="segment" required value={segment} onChange={(e) => setSegment(e.target.value)}>
              <option value="" disabled>Select one</option>
              {FORM_SEGMENTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {errors.segment && <span className="err">{errors.segment}</span>}
          </div>
        )}
        {!isWaitlist && !industry && !isClinic && !compact && segment === "employer" && select("industry", "Industry", INDUSTRY)}
        {!isWaitlist && select("volume", isClinic ? "Tests per month at your site" : "Tests per month", VOLUME, true)}
        {!isWaitlist && bgField(!!compact)}
        {variant === "sample" && !compact && (
          <div className="field full">
            <label htmlFor="f-message">How can we help?</label>
            <textarea id="f-message" name="message" defaultValue={defaultMessage} />
          </div>
        )}
          </>
        )}
        <label className="check full"><input type="checkbox" name="newsletter" defaultChecked /> Send me The Labb Report</label>
        <div className="hp" aria-hidden="true">
          <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
        </div>
      </div>
      <button type="submit" className="btn btn-primary btn-block" style={{ marginTop: 22 }} disabled={state === "sending"}>
        {state === "sending" ? "Sending..." : submitLabel || (consult ? "Request a consultation" : "Get a Quote")}
      </button>
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="fine">
        We use your details to respond and follow up about your program. See our <a href="/privacy">privacy policy</a>.
      </p>
    </form>
  );
}
