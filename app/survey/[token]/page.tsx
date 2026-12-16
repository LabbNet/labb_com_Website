import type { Metadata } from "next";
import { markSurveyOpened, RATING_LABELS, SURVEY_QUESTIONS, surveyByToken, surveyOpen } from "@/lib/surveys";

export const metadata: Metadata = { title: "Your feedback", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// Post-call feedback survey. Opened from the link Labb emails after a call or meeting.
export default async function Survey({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ e?: string; done?: string }> }) {
  const { token } = await params;
  const { e, done } = await searchParams;
  const r = await surveyByToken(token);

  if (r && (done || r.submitted_at)) {
    return (
      <Shell>
        <span className="eyebrow">Labb feedback</span>
        <h1>Thank you for your feedback.</h1>
        <p className="lede">We read every response, and it helps us serve you better. If anything needs our attention, reply to our email or write to <a href="mailto:info@labb.com">info@labb.com</a>.</p>
      </Shell>
    );
  }
  if (!r || !surveyOpen(r)) {
    return (
      <Shell>
        <h1>This survey link is no longer active.</h1>
        <p className="lede">It may have expired. We&apos;d still like to hear from you: write to <a href="mailto:info@labb.com">info@labb.com</a>.</p>
      </Shell>
    );
  }
  await markSurveyOpened(r);
  const first = (r.recipient_name || "").split(" ")[0];

  return (
    <Shell>
      <span className="eyebrow">Labb feedback</span>
      <h1 style={{ marginBottom: 8 }}>How was your call{r.host_name ? ` with ${r.host_name}` : ""}?</h1>
      <p className="lede" style={{ marginTop: 0 }}>
        {first && !first.includes("@") ? `${first}, your` : "Your"} opinion is important to us. In an effort to provide the best possible service, we would like your feedback on the areas below.
      </p>
      <form className="hero-card survey-form" action={`/api/survey/${token}`} method="post">
        {e && <div className="form-error" role="alert" style={{ marginBottom: 16 }}>{e === "session" ? "Your session expired. Please submit again." : "Please choose a rating for each item, or Not applicable."}</div>}
        <p className="fine" style={{ textAlign: "left", margin: "0 0 6px" }}>1 is Poor and 5 is Excellent.</p>
        {SURVEY_QUESTIONS.map((q, i) => (
          <fieldset key={q.key} className="sv-q">
            <legend><span className="sv-num">{i + 1}</span>{q.label}</legend>
            <div className="sv-scale">
              {RATING_LABELS.map((label, n) => (
                <label key={label} className="sv-opt">
                  <input type="radio" name={q.key} value={n + 1} required />
                  <span><strong>{n + 1}</strong><small>{label}</small></span>
                </label>
              ))}
              <label className="sv-opt sv-na">
                <input type="radio" name={q.key} value="na" required />
                <span><strong>N/A</strong><small>Not applicable</small></span>
              </label>
            </div>
          </fieldset>
        ))}
        <div className="field" style={{ marginTop: 18 }}>
          <label htmlFor="sv-c">Additional details (optional)</label>
          <textarea id="sv-c" name="comments" rows={5} maxLength={4000} placeholder="Anything else you'd like us to know: what went well, what we could do better, or questions you still have" />
        </div>
        <button className="btn btn-primary" type="submit" style={{ marginTop: 16 }}>Submit feedback</button>
      </form>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <section className="section">
      <div className="wrap" style={{ maxWidth: 760 }}>{children}</div>
    </section>
  );
}
