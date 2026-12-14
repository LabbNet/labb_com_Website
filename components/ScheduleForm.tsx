import { SlotPicker } from "@/components/SlotPicker";
import { openSlots, SLOT_MIN } from "@/lib/meetings";

const MSG: Record<string, string> = {
  taken: "Sorry, that time was just taken. Please choose another.",
  pick: "Choose a time first.",
  invalid: "Please enter your name, a valid work email and your organization.",
};

// Public "Schedule a call with Labb" page, for links Labb team members put in their own emails.
export async function ScheduleForm({ host, partner, m }: { host: { id: string; name: string; slug?: string } | null; partner?: { name: string; clinic: string | null; email: string } | null; m?: string }) {
  // A CPP member's page never falls back to the Labb team's times.
  const slots = partner && !host ? [] : await openSlots(host?.id ?? null);
  const org = partner ? partner.clinic || partner.name : "Labb";
  return (
    <section className="section" style={{ paddingTop: 40 }}>
      <div className="wrap" style={{ maxWidth: 820 }}>
        <span className="eyebrow">{partner ? "Authorized Labb partner" : "Labb"}</span>
        <h1 style={{ fontSize: "2rem", margin: "6px 0 10px" }}>Schedule a call with {partner ? (partner.clinic ? `${partner.name}, ${partner.clinic}` : partner.name) : host ? host.name : "Labb"}</h1>
        <p style={{ marginTop: 0 }}>Pick a time for a {SLOT_MIN} minute video call{host || partner ? "" : " with a member of the Labb team"} to {partner ? "talk about your testing needs" : "go over all of Labb\u2019s programs"} and find the right fit for your organization. You&apos;ll get a video meeting link by email as soon as you book.</p>
        {m && MSG[m] && <p className="form-error" role="alert">{MSG[m]}</p>}
        {!slots.length ? (
          <div className="hero-card" style={{ marginTop: 20 }}>
            <p style={{ margin: 0 }}>There are no open times right now. Email <a href={`mailto:${partner ? partner.email : "info@labb.com"}`}>{partner ? partner.email : "info@labb.com"}</a> and {partner ? `${org} will` : "we\u2019ll"} find a time with you.</p>
          </div>
        ) : (
          <form action="/api/schedule" method="post" style={{ marginTop: 20 }}>
            <input type="hidden" name="with" value={host ? host.slug || host.name.split(" ")[0].toLowerCase() : ""} />
            <div aria-hidden="true" style={{ position: "absolute", left: "-9999px" }}><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
            <SlotPicker slots={slots.map((x) => x.start.toISOString())} submitLabel="Book my call">
              <div className="fields sp-fields">
                <div className="field"><label htmlFor="sc-fn">First name<span className="req">*</span></label><input id="sc-fn" name="first_name" required maxLength={80} autoComplete="given-name" /></div>
                <div className="field"><label htmlFor="sc-ln">Last name</label><input id="sc-ln" name="last_name" maxLength={80} autoComplete="family-name" /></div>
                <div className="field"><label htmlFor="sc-em">Work email<span className="req">*</span></label><input id="sc-em" name="email" type="email" required maxLength={200} autoComplete="email" /></div>
                <div className="field"><label htmlFor="sc-co">Organization<span className="req">*</span></label><input id="sc-co" name="company" required maxLength={160} autoComplete="organization" /></div>
                <div className="field"><label htmlFor="sc-ph">Phone (optional)</label><input id="sc-ph" name="phone" type="tel" maxLength={40} autoComplete="tel" /></div>
                {!partner && (
                  <div className="field full">
                    <span style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>What is this call about?<span className="req">*</span></span>
                    <label className="check"><input type="radio" name="purpose" value="new" required defaultChecked /><span>I&apos;m new to Labb</span></label>
                    <label className="check"><input type="radio" name="purpose" value="client" required /><span>I&apos;m an existing Labb client (support or account question)</span></label>
                  </div>
                )}
                <div className="field"><label htmlFor="sc-nt">Anything we should know? (optional)</label><input id="sc-nt" name="notes" maxLength={1000} placeholder="Locations, number of employees, current program" /></div>
              </div>
            </SlotPicker>
            <p className="fine" style={{ textAlign: "left", marginTop: 10 }}>By booking you agree to be contacted about your request. See our <a href="/privacy">Privacy Policy</a>.</p>
          </form>
        )}
      </div>
    </section>
  );
}
