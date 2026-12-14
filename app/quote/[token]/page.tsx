import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { QuoteFrame } from "@/components/QuoteFrame";
import { QuoteOrder } from "@/components/QuoteOrder";
import { QuoteBilling } from "@/components/QuoteBilling";
import { SignaturePad } from "@/components/SignaturePad";
import { currentAccount } from "@/lib/auth";
import { contractLink, contractsForQuote } from "@/lib/quoteContracts";
import { stripeEnabled } from "@/lib/commerce";
import { leadName } from "@/lib/leads";
import { AUTOPAY_CONSENT_TEXT, NEW_FLOW_BILLING_NOTE, START_DATE_MAX_DAYS, addDays, isNewFlowQuote, todayEt, usesHandoverFlow } from "@/lib/leadToClient";
import { clientCanChangeStart } from "@/lib/handoverJobs";
import { hasFirstShipment } from "@/lib/handover";
import { drugsFor, termChoice, getQuoteByToken, isLockedStatus, leadCanEdit, money, quoteNumber, sectionOf, shownDescription, totals, shipRate } from "@/lib/salesQuotes";

export const metadata: Metadata = { title: "Your Labb quote", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const day = (d: Date) => new Date(d).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

// A lead's quote: open it, adjust quantities, sign and pay what's due today.
export default async function QuotePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ open?: string; paid?: string; signed?: string; scheduled?: string; start?: string; e?: string; preview?: string; commented?: string }> }) {
  const { token } = await params;
  const sp = await searchParams;
  const data = await getQuoteByToken(token);
  if (!data) notFound();
  const { q, items, lead, rep } = data;
  const me = await currentAccount();
  const owner = !!q.member_id && me?.id === q.member_id;
  const staff = me?.role === "admin" || owner;
  if (q.status === "draft" && !staff) notFound();
  // Lead to client: before signing, whether signing would use it; after signing, the flow it was signed under.
  const handover = isLockedStatus(q.status) ? q.flow === "lead-to-client" : usesHandoverFlow(q);
  const newFlow = isNewFlowQuote(q);
  const today = todayEt();
  const startDay = q.start_date ? day(q.start_date) : null;
  const cardPay = q.payment_mode === "labb-card" && stripeEnabled;
  const biller = q.payment_mode === "partner" ? rep?.clinic || rep?.name || "Your Labb partner" : q.member_id ? "Labb" : "Your Labb rep";
  const expired = new Date(q.expires_on) < new Date(new Date().toISOString().slice(0, 10)) && !isLockedStatus(q.status);
  const t = totals(items, q.saas_term, shipRate(q));
  const contracts = q.design === "v2" ? await contractsForQuote(q, items) : [];
  // Rep preview: exactly what the lead sees after opening, with the order form and signing shown but switched off.
  const preview = staff && sp.preview === "1" && !isLockedStatus(q.status);
  const open = preview || sp.open === "1" || sp.paid === "1" || sp.signed === "1" || isLockedStatus(q.status);
  const editable = (preview || ["sent", "viewed"].includes(q.status)) && !expired;
  const who = lead.company || leadName(lead);
  const det = ((lead.data as { details?: Record<string, string> } | null)?.details) || {};
  const prev = q.billing;
  const billDefaults = prev
    ? { email: prev.email, phone: prev.phone, ...prev.bill }
    : { email: lead.email, phone: lead.phone || "", address1: det.address1, address2: det.address2, city: det.city || lead.city || "", state: det.state || lead.state || "", zip: det.zip };
  // On CPP member quotes the member is the client's authorized Labb rep.
  const repLabel = q.member_id ? `${rep?.name || "your rep"}${rep?.clinic ? ` at ${rep.clinic}` : ""}` : "your Labb rep";

  // Lead to client (LC-32): the account is set up at signing; billing, and the first shipment when products
  // were accepted, start on the start date. Until the handover is confirmed (still scheduled) the account is
  // being set up; "ready now" only once it has started (review N1).
  const ships = hasFirstShipment(items);
  const startAhead = !!q.start_date && new Date(q.start_date).toISOString().slice(0, 10) > today;
  const billingLine = `Billing starts on ${startDay || "your start date"}.${ships ? ` Your first shipment goes out on ${startDay || "your start date"}.` : ""}`;
  const settingUpLine = `We're setting up your account now. It'll be ready in a few minutes. ${billingLine}`;
  // Subscription only is offered when the quote has a one-time item the lead could change (leadCanEdit: priced and
  // one-time); it leaves off exactly those, and included (unpriced) lines stay (owner ruling 2026-12-13).
  const offerSubOnly = handover && items.some(leadCanEdit);
  // Labb sets up a first order only when a product would be left off; an included (unpriced) product stays and
  // still ships (review W2). When only fees would be left off, no first order is promised.
  const subOnlyFirstOrder = hasFirstShipment(items.filter(leadCanEdit));
  const includedShips = hasFirstShipment(items.filter((i) => !leadCanEdit(i)));
  const subOnlyLabel = !subOnlyFirstOrder ? "Subscription only. Leave the one-time items off."
    : includedShips ? "Subscription only. Items your Labb rep set on the quote stay on your order. Labb will set up the rest of my first order with me."
    : "Subscription only. Labb will set up my first order with me.";
  // Lead to client: moving the start date (the confirmation email's ?start=1#start link), before and after the handover.
  const startForm = (
    <>
      {clientCanChangeStart(q) ? (
        <form action="/api/quote" method="post" className="qp-start">
          <input type="hidden" name="token" value={token} /><input type="hidden" name="action" value="start-date" />
          <label htmlFor="s-move">Need a different day? Pick a new start date:</label>{" "}
          <input id="s-move" type="date" name="start_date" required min={today} max={addDays(today, START_DATE_MAX_DAYS)} defaultValue={q.start_date ? new Date(q.start_date).toISOString().slice(0, 10) : today} />{" "}
          <button className="btn btn-primary btn-sm" type="submit">Change your start date</button>
        </form>
      ) : null}
      {(sp.e === "locked" || (sp.start === "1" && !clientCanChangeStart(q))) && <p>This can&apos;t be changed online any more. Contact Labb. <a href={`mailto:${rep?.email || "info@labb.com"}`}>{rep?.email || "info@labb.com"}</a></p>}
      {sp.e === "later" && <p className="form-error">We couldn&apos;t change your start date just now. Please try again in a few minutes.</p>}
      {sp.e === "start" && <p className="form-error">Choose a start date from today to {START_DATE_MAX_DAYS} days from now.</p>}
    </>
  );

  return (
    <section className="section qp">
      <div className="wrap" style={{ maxWidth: 980 }}>
        {preview ? <p className="qp-staff qp-preview"><strong>Preview.</strong> This is exactly what {leadName(lead)} sees after opening the quote. You can try the quantity buttons; nothing is saved, and the signing button is switched off. Opening it here doesn&apos;t count as the lead opening it.</p>
          : staff && <p className="qp-staff">{owner ? "This is your quote." : <>You&apos;re signed in as Labb staff.</>} Opening this page doesn&apos;t count as the lead opening it.</p>}
        {!open ? (
          <div className="hero-card qp-cover">
            <span className="lp-eyebrow">Quote {quoteNumber(q)}</span>
            <h1>{q.title}</h1>
            <p>Prepared for {lead.company || leadName(lead)} by {rep?.name || "the Labb team"}{q.member_id ? `, ${rep?.clinic ? `${rep.clinic}, ` : ""}Labb Authorized Channel Partner` : ""}.</p>
            {expired ? <p className="form-error">This quote expired on {day(q.expires_on)}. Contact {rep?.email || "info@labb.com"} for an updated quote.</p> : (
              <>
                {newFlow ? <p className="qp-due">{NEW_FLOW_BILLING_NOTE}</p> : <p className="qp-due">Due at acceptance: <strong>{money(t.dueToday)}</strong></p>}
                <form action="/api/quote" method="post">
                  <input type="hidden" name="token" value={token} /><input type="hidden" name="action" value="open" />
                  <button className="btn btn-primary" type="submit">Open your quote</button>
                </form>
                <p className="fine">Valid until {day(q.expires_on)}.</p>
              </>
            )}
          </div>
        ) : (
          <>
            {handover && q.status === "scheduled" ? (
              <div className="qp-banner ok" id="start"><strong>Your card is saved and nothing was charged.</strong> {settingUpLine}
                {startForm}
              </div>
            ) : handover && q.status === "started" ? (
              <div className="qp-banner ok" id="start">{startAhead ? <><strong>Your account is ready now.</strong> {billingLine} Check your email for your login.</> : <><strong>Your Labb account is set up.</strong> Check your email for your login.</>}
                {startForm}
              </div>
            ) : handover && q.status === "handover_failed" ? (
              <div className="qp-banner"><strong>We&apos;re setting up your account.</strong> Your Labb team will contact you.</div>
            ) : handover && q.status === "signed" ? (
              <div className="qp-banner"><strong>Signed by {q.signed_name}.</strong> Save your card to finish.
                <form action="/api/quote" method="post" style={{ display: "inline" }}><input type="hidden" name="token" value={token} /><input type="hidden" name="action" value="card" /> <button className="btn btn-primary btn-sm" type="submit">Save your card</button></form>
                {sp.e === "card" && <span className="form-error"> The card wasn&apos;t saved. Try again.</span>}
              </div>
            ) : sp.paid === "1" || q.status === "paid" ? (
              <div className="qp-banner ok"><strong>Thank you. Your order is confirmed.</strong> {q.paid_cents != null ? `We received ${money(q.paid_cents)}. ` : "Your payment is being confirmed. "}{q.member_id ? `${rep?.clinic || rep?.name || "Your Labb partner"} will contact you about onboarding and shipping.` : "Your Labb team will contact you about onboarding and shipping."}</div>
            ) : q.status === "signed" ? (
              <div className="qp-banner"><strong>Signed by {q.signed_name}.</strong> {cardPay ? <>Complete payment of <strong>{money(t.dueToday)}</strong> to finalize your order.</> : <>{biller} will send an invoice for {money(t.dueToday)} to finalize your order.</>}
                {cardPay && <form action="/api/quote" method="post" style={{ display: "inline" }}><input type="hidden" name="token" value={token} /><input type="hidden" name="action" value="pay" /> <button className="btn btn-primary btn-sm" type="submit">Pay now</button></form>}
                {sp.e === "pay" && <span className="form-error"> Checkout couldn&apos;t start. Try again or contact {rep?.email || "info@labb.com"}.</span>}
              </div>
            ) : expired ? (
              <div className="qp-banner"><strong>This quote expired on {day(q.expires_on)}.</strong> Contact {rep?.email || "info@labb.com"} for an updated quote.</div>
            ) : q.status === "declined" ? (
              <div className="qp-banner">This quote is no longer active. Contact {rep?.email || "info@labb.com"} with any questions.</div>
            ) : null}

            {(q.status === "paid" || q.status === "scheduled" || q.status === "started" || !!q.paid_at) && (
              <div className="hero-card qp-comment" id="comment" style={{ margin: "18px 0" }}>
                <h2 style={{ fontSize: "1.2rem", margin: "0 0 6px" }}>Questions or notes for your sales rep?</h2>
                {sp.commented === "1" ? (
                  <p className="form-ok" role="status" style={{ margin: 0 }}>Thank you. Your comment was sent to {q.member_id ? (rep?.name || "your Labb partner") : rep?.name ? `${rep.name} at Labb` : "your Labb team"}, and they&apos;ll reply by email. You can send another below.</p>
                ) : (
                  <p className="fine" style={{ textAlign: "left", margin: "0 0 10px" }}>Anything about shipping, setup, users or locations goes straight to {q.member_id ? (rep?.name ? `${rep.name}${rep.clinic ? ` at ${rep.clinic}` : ""}` : "your Labb partner") : rep?.name || "your Labb team"}.</p>
                )}
                {(sp.e === "comment" || sp.e === "comment-limit") && <p className="form-error" role="alert">{sp.e === "comment" ? "Type a comment first." : "You've sent several comments already. Reply to your rep's email instead."}</p>}
                <form action="/api/quote" method="post">
                  <input type="hidden" name="token" value={token} /><input type="hidden" name="action" value="comment" />
                  <div className="field"><label htmlFor="qc-name">Your name</label><input id="qc-name" name="name" maxLength={120} defaultValue={q.signed_name || ""} autoComplete="name" /></div>
                  <div className="field" style={{ marginTop: 10 }}><label htmlFor="qc-text">Comment</label><textarea id="qc-text" name="comment" required rows={4} maxLength={3000} /></div>
                  <button className="btn btn-primary" type="submit" style={{ marginTop: 12 }} disabled={preview}>Send to my sales rep</button>
                </form>
              </div>
            )}

            <div className="qp-doc">
              <p className="qp-print"><a href={`/quote/${token}/print`} target="_blank" rel="noreferrer">Print or save as PDF</a></p>
              <QuoteFrame src={`/quote/${token}/print?v=${new Date(q.updated_at).getTime()}`} title={`Quote ${quoteNumber(q)}`} />
            </div>

            <div className="hero-card qp-order">
              <h2>{editable ? "Review and adjust your order" : "Your order"}</h2>
              {editable && <p className="qo-intro">Use the <strong>−</strong> and <strong>+</strong> buttons to change test kits, equipment and other products. Software is set by {repLabel}. Totals update as you go. Select <strong>Update my quote</strong> before you sign.</p>}
              <QuoteOrder token={token} handover={newFlow} shipPerBox={shipRate(q)} editable={editable} preview={preview} repLabel={repLabel} termChoice={termChoice(q, lead)} term={q.saas_term || "monthly"} items={items.map((i) => ({ id: String(i.id), name: i.name, description: shownDescription(i) || null, drugs: drugsFor(i), section: sectionOf(i), sku: i.sku, unit: i.unit, unit_cents: i.unit_cents, qty: i.qty, min_qty: i.min_qty, adjustable: leadCanEdit(i), billing: i.billing, category: i.category ?? null }))} />
            </div>

            {editable && (
              <form id="accept" action={preview ? undefined : "/api/quote"} method="post" className="hero-card qp-accept">
                <h2>Accept and sign</h2>
                {handover ? <p>Sign to accept quote {quoteNumber(q)} for {who}. {NEW_FLOW_BILLING_NOTE}</p> : <p>Sign to accept quote {quoteNumber(q)} for {who}. {t.dueToday > 0 ? (cardPay ? <>You&apos;ll then pay <strong>{money(t.dueToday)}</strong> by card or bank on a secure checkout page to finalize your order.</> : <>{biller} will then send an invoice for <strong>{money(t.dueToday)}</strong> to finalize your order.</>) : null}</p>}
                {sp.e === "sign" && <p className="form-error">Type your full name and check both boxes to sign.</p>}
                {sp.e === "empty" && <p className="form-error">Add at least one item before you accept.</p>}
                {sp.e === "subonly" && <p className="form-error">Subscription only needs a monthly plan on the quote. Untick it or ask {repLabel}.</p>}
                {sp.e === "billing" && <p className="form-error">Complete the billing email, phone and address{" "}(and the shipping address, if different) before you sign.</p>}
                {sp.e === "start" && <p className="form-error">Choose a start date from today to {START_DATE_MAX_DAYS} days from now.</p>}
                {sp.e === "consent" && <p className="form-error">Check the card authorization box to sign.</p>}
                <input type="hidden" name="token" value={token} /><input type="hidden" name="action" value="accept" />
                <div className="qp-fields">
                  <div className="field"><label htmlFor="s-name">Full name<span className="req">*</span></label><input id="s-name" name="name" required minLength={3} maxLength={120} autoComplete="name" defaultValue={leadName(lead) !== lead.email ? leadName(lead) : ""} /></div>
                  <div className="field"><label htmlFor="s-title">Title</label><input id="s-title" name="title" maxLength={120} autoComplete="organization-title" /></div>
                </div>
                <QuoteBilling d={billDefaults} />
                {contracts.length > 0 && (
                  <div className="field"><label>Agreements included with this quote</label>
                    <ul className="qp-contracts">{contracts.map((c) => <li key={c.id}><a href={contractLink(c.id, token)} target="_blank" rel="noreferrer">{c.title}</a> <span className="fine">version {c.version}, PDF</span></li>)}</ul></div>
                )}
                {handover && (
                  <div className="field" id="start"><label htmlFor="s-start">When do you want to begin?<span className="req">*</span></label><input id="s-start" type="date" name="start_date" required min={today} max={addDays(today, START_DATE_MAX_DAYS)} defaultValue={today} /></div>
                )}
                {offerSubOnly && (
                  <label className="qp-check"><input type="checkbox" name="subscription_only" value="1" /> {subOnlyLabel}</label>
                )}
                <div className="field"><label>Signature (draw with your mouse or finger)</label><SignaturePad /></div>
                <label className="qp-check"><input type="checkbox" name="agree" value="1" required /> I accept this quote for {who}{contracts.length ? " and the agreements listed above" : ""} and confirm I&apos;m authorized to sign for it. Prices and quantities are as shown above{t.monthly > 0 && !handover ? "; software bills monthly after the first month" : ""}. Lab and MRO services are billed as used.</label>
                {handover && <label className="qp-check"><input type="checkbox" name="autopay" value="1" required /> {AUTOPAY_CONSENT_TEXT}</label>}
                <label className="qp-check"><input type="checkbox" name="esign" value="1" required /> I agree to sign electronically. My typed name and signature have the same effect as a handwritten signature.</label>
                <button className="btn btn-primary" type={preview ? "button" : "submit"} disabled={preview} title={preview ? "Switched off in preview" : undefined}>{handover ? "Sign and save your card" : t.dueToday > 0 && cardPay ? `Sign and continue to payment (${money(t.dueToday)})` : q.payment_mode === "partner" ? "Sign to accept" : "Sign and accept"}</button>
                <p className="fine" style={{ textAlign: "left" }}>We record your name, the date and time, and your IP address with your signature. Questions first? Email {rep?.email || "info@labb.com"}{rep?.phone ? ` or call ${rep.phone}` : ""}.</p>
              </form>
            )}
          </>
        )}
      </div>
    </section>
  );
}
