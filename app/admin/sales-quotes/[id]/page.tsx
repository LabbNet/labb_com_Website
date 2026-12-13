import Link from "next/link";
import { BillingRecord } from "@/components/BillingRecord";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { AdminBar, Flash } from "@/components/AdminBar";
import { QuoteEmailCard } from "@/components/QuoteEmailCard";
import { CopyLink } from "@/components/CopyLink";
import { fmtDate, readFlash, requireAdmin } from "@/lib/admin";
import { sql } from "@/lib/db";
import { addableContracts, contractLink, contractsForQuote } from "@/lib/quoteContracts";
import { PLATFORMS, PROSPECTS } from "@/lib/quoteDocument";
import { leadName, type LeadRow } from "@/lib/leads";
import { addDays, START_DATE_MAX_DAYS, todayEt } from "@/lib/leadToClient";
import {
  aiReady, BILLING_LABEL, SAAS_TERMS, termChoice, termInfo, quoteEmailDraft, QUOTE_SECTIONS, sectionOf, syncCatalogLines, KIT_BOX, leadCanEdit, lineCents, packOf, billingFor, priceFor, type PriceRow, getQuote, money, PRICE_LEVELS, QUOTE_KINDS, QUOTE_PRICE_CATEGORIES, QUOTE_STATUS, quoteNumber, quoteUrl, repFor, totals, shipRate, isLockedStatus } from "@/lib/salesQuotes";

export const metadata: Metadata = { title: "Quote", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// Quote builder: line items, prices and quantities, AI edits, layout, versions, approve and send.
export default async function QuoteEditor({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireAdmin(`/admin/sales-quotes/${id}`);
  await syncCatalogLines(id);
  const data = await getQuote(id);
  if (!data) notFound();
  const { q, items } = data;
  const db = sql();
  const [[lead], rep, flash, admins, catalog, versions] = await Promise.all([
    db<LeadRow[]>`select * from leads where id = ${q.lead_id}`,
    repFor(q),
    readFlash(),
    db<{ id: string; name: string }[]>`select id, name from members where role = 'admin' and status <> 'disabled' order by name`,
    db<(PriceRow & { id: string })[]>`select * from quote_price_items where active order by sort, name`,
    db<{ id: string; summary: string | null; prompt: string | null; created_at: Date; by: string | null }[]>`
      select v.id::text, v.summary, v.prompt, v.created_at, m.name as by from sales_quote_versions v left join members m on m.id = v.created_by
      where v.quote_id = ${q.id} order by v.created_at desc limit 5`,
  ]);
  if (!lead) notFound();
  const t = totals(items, q.saas_term, shipRate(q));
  const v2 = q.design === "v2";
  const locked = isLockedStatus(q.status);
  const contracts = v2 ? await contractsForQuote(q, items) : [];
  const addable = v2 && !locked ? await addableContracts(q, contracts) : [];
  const emailDraft = await quoteEmailDraft(String(q.id));
  type Row = { kind: "item"; i: (typeof items)[number]; cat: string | null };
  const secOrder = (k: string) => QUOTE_SECTIONS.findIndex((x) => x.key === k);
  const rows: Row[] = items.map((i, n) => ({ kind: "item" as const, i, cat: sectionOf(i) as string, n })).sort((a, b) => secOrder(a.cat) - secOrder(b.cat) || a.n - b.n);
  const kind = QUOTE_KINDS.find((k) => k.value === q.kind)!;
  const expires = new Date(q.expires_on).toISOString().slice(0, 10);
  const act = (action: string, children: React.ReactNode, cls = "") => (
    <form action="/api/admin/sales-quotes" method="post" className={cls}>
      <input type="hidden" name="action" value={action} /><input type="hidden" name="quote" value={q.id} />
      {children}
    </form>
  );
  // Lead to client: handover state for staff (the billing system's errors are shown here, never to the lead).
  const lcFlow = q.flow === "lead-to-client";
  const LC_HEADING: Record<string, string> = { signed: "Signed, card not saved yet", scheduled: "Scheduled", started: "Started", handover_failed: "Setup failed" };
  const today = todayEt();
  const startYmd = q.start_date ? new Date(q.start_date).toISOString().slice(0, 10) : "";
  // Before the handover the change is local; after it (started) the billing system confirms it.
  const canMoveStart = lcFlow && (q.status === "scheduled" || q.status === "started");
  const stripeBase = `https://dashboard.stripe.com/${(process.env.STRIPE_SECRET_KEY || "").trim().startsWith("sk_live_") ? "" : "test/"}`;
  const he = q.handover_error;
  const catLabel = (c: string | null) => QUOTE_SECTIONS.find((x) => x.key === c)?.title ?? QUOTE_PRICE_CATEGORIES.find((x) => x.value === c)?.label ?? "Other";

  return (
    <>
      <AdminBar title="Quote" current="/admin/sales-quotes" />
      <section className="section qb" style={{ paddingTop: 24 }}>
        <div className="wrap">
          <p style={{ margin: "0 0 12px" }}><Link href={`/admin/leads/${lead.id}?tab=quotes`}>← {leadName(lead)}</Link> · <Link href="/admin/sales-quotes">All quotes</Link></p>
          <Flash flash={flash} />
          <header className="qb-head">
            <div>
              <span className="lp-eyebrow">{quoteNumber(q)} · {kind.label} quote · created {fmtDate(q.created_at)}</span>
              <h1>{q.title}</h1>
              <p className="lp-org">{leadName(lead)}{lead.company ? `, ${lead.company}` : ""} · {lead.email}</p>
              <p className="lp-chips"><span className={`qs qs-${q.status}`}>{QUOTE_STATUS[q.status]}</span>
                {q.sent_at && <span className="tag plain">Sent {fmtDate(q.sent_at)}</span>}
                <span className="tag plain">{q.open_count ? `Opened ${q.open_count}× · last ${fmtDate(q.last_opened_at)}` : "Not opened yet"}</span>
                <span className="tag plain">{q.status === "draft" && !q.expires_manual ? "Valid 30 days from the day it's sent" : `Valid until ${new Date(q.expires_on).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`}</span></p>
            </div>
            <div className="qb-due">
              <span>Due at acceptance</span><strong>{money(t.dueToday)}</strong>
              <em>{money(t.once)} one time{t.shipping ? ` + ${money(t.shipping)} shipping` : ""}{t.monthly ? ` + ${money(t.saas)} first ${t.term.period} of software${t.term.discount ? ` (${Math.round(t.term.discount * 100)}% off)` : ""}` : ""}</em>
              <div className="qb-acts">
                <a href={`/quote/${q.token}?preview=1`} target="_blank" rel="noreferrer" className="btn btn-outline-light btn-sm">View quote</a>
                {!locked && <a href="#send" className="btn btn-primary btn-sm">{q.status === "draft" ? "Review email and send" : "Send again"}</a>}
              </div>
              {!locked && <em className="qb-sendto">{`Goes to ${lead.email}. You see and can edit the email before it's sent.`}</em>}
              {q.status !== "draft" && <div style={{ marginTop: 8 }}><CopyLink url={quoteUrl(q.token)} label="Copy the lead's quote link" /></div>}
              {!locked && q.status !== "draft" && q.status !== "declined" && act("decline", <button className="linkish qb-decline" type="submit">Mark as declined</button>)}
            </div>
          </header>

          {locked && (
            <div className="hero-card qb-signed">
              <h2>{lcFlow ? LC_HEADING[q.status] ?? QUOTE_STATUS[q.status] : q.status === "paid" ? "Accepted, signed and paid" : "Signed, waiting for payment"}</h2>
              <p>Signed by <strong>{q.signed_name}</strong>{q.signed_title ? `, ${q.signed_title}` : ""} on {fmtDate(q.signed_at)} ET from {q.signed_ip || "unknown IP"}.</p>
              {q.signature_png && /^data:image\/png;base64,/.test(q.signature_png) && <img src={q.signature_png} alt={`Signature of ${q.signed_name}`} className="qb-sig" />}
              <BillingRecord b={q.billing} />
              {lcFlow && (
                <div className="qb-handover">
                  <h3>Account setup</h3>
                  <p>Start date: <strong>{startYmd || "not set"}</strong>{q.status === "started" ? " (a change goes to the billing system, which refuses it once billing has started or the first order is released)" : ""}</p>
                  {canMoveStart && act("start-date", <>
                    <label htmlFor="q-start">New start date</label>{" "}
                    <input id="q-start" type="date" name="start_date" required min={today} max={addDays(today, START_DATE_MAX_DAYS)} defaultValue={startYmd || today} />{" "}
                    <button className="btn btn-outline-dark btn-sm" type="submit">Change start date</button>
                    <span className="fine"> The client is emailed the new date.</span>
                  </>)}
                  <p>Card: {q.stripe_customer ? <a href={`${stripeBase}customers/${q.stripe_customer}`} target="_blank" rel="noreferrer">Stripe customer {q.stripe_customer}</a> : "no Stripe customer yet"}
                    {q.stripe_payment_method ? ` · payment method …${q.stripe_payment_method.slice(-8)}` : " · no card saved yet"}</p>
                  <p>{`Attempts: ${q.handover_attempts}`}{q.handover_next_at ? ` · next automatic retry ${fmtDate(q.handover_next_at)} ET` : q.status === "handover_failed" ? " · no automatic retry" : ""}</p>
                  {he && q.status === "handover_failed" && <p>{`Last error: ${[he.step || "none", he.error, he.message].join(" · ")}`}<br />{`Retryable: ${he.retryable ? "yes" : "no"}`}</p>}
                  {q.status === "handover_failed" && act("retry-handover", <button className="btn btn-primary btn-sm" type="submit">Retry account setup</button>)}
                  {q.status === "started" && q.handover_result && <p>{`LWD client ID: ${q.handover_result.client_id} · Order ID: ${q.handover_result.order_id ?? "none"} · Subscription ID: ${q.handover_result.subscription_id ?? "none"}`}{q.started_at ? ` · started ${fmtDate(q.started_at)} ET` : ""}</p>}
                </div>
              )}
              <div className="qb-onb"><a className="btn btn-outline-dark btn-sm" href={`/api/sales-quotes/onboarding?id=${q.id}`} target="_blank" rel="noreferrer">Onboarding and shipping PDF</a>
                <form action="/api/sales-quotes/onboarding" method="post"><input type="hidden" name="id" value={q.id} /><button className="btn btn-outline-dark btn-sm" type="submit">Send to onboarding team again</button></form></div>
              {q.paid_at && <p>Paid {money(q.paid_cents || 0)} on {fmtDate(q.paid_at)} ET{q.stripe_session ? ` (Stripe ${q.stripe_session.slice(0, 24)}…)` : ""}.</p>}
              {q.stripe_subscription && <p>Software subscription: <strong>{q.subscription_status || "active"}</strong>, renews {termInfo(q.saas_term).value} at {money(t.saas)} per {termInfo(q.saas_term).period}. <a href={`https://dashboard.stripe.com/subscriptions/${q.stripe_subscription}`} target="_blank" rel="noreferrer">Open in Stripe</a></p>}
              <p className="fine" style={{ textAlign: "left" }}>Record of what was signed: {q.signed_hash?.slice(0, 16)}. This quote is locked; duplicate it to make changes.</p>
              {act("duplicate", <button className="btn btn-outline-dark btn-sm" type="submit">Duplicate into a new draft</button>)}
            </div>
          )}

          <div className="qb-tools">
              {!locked && (
                <div className="hero-card qb-details">
                  <h3>Details</h3>
                  <div className="field"><label htmlFor="q-title">Title</label><input id="q-title" name="title" form="qb-form" defaultValue={q.title} maxLength={200} /></div>
                  <div className="qb-two">
                    <div className="field"><label htmlFor="q-exp">Valid until</label><input id="q-exp" name="expires" form="qb-form" type="date" defaultValue={expires} />{q.status === "draft" && !q.expires_manual && <span className="fine">Becomes 30 days from the send date unless you change it.</span>}</div>
                    <div className="field"><label htmlFor="q-rep">Rep</label>
                      <select id="q-rep" name="rep" form="qb-form" defaultValue={q.rep_id || ""}>{admins.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
                  </div>
                  {termChoice(q, lead) && <div className="field"><label htmlFor="q-term">Software billing</label>
                    <select id="q-term" name="saas_term" form="qb-form" defaultValue={q.saas_term || "monthly"}>{SAAS_TERMS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select>
                    <span className="fine">The clinic can change this on the quote. The first {termInfo(q.saas_term).period} of software is due at acceptance.</span></div>}
                  <div className="field"><label htmlFor="q-notes">Internal notes</label><textarea id="q-notes" name="notes" form="qb-form" rows={2} defaultValue={q.notes || ""} placeholder="Only the team sees these" /></div>
                </div>
              )}
              {!locked && (
                <div className="hero-card">
                  <h3>Pricing tier</h3>
                  {act("level", <>
                    <label className="sr-only" htmlFor="q-level">Pricing tier</label>
                    <select id="q-level" name="level" defaultValue={q.price_level}>{PRICE_LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</select>
                    <button className="btn btn-outline-dark btn-sm" type="submit">Apply tier prices</button>
                    <p className="fine" style={{ textAlign: "left", margin: 0 }}>Sets every price-list line to this tier. To go off-tier, change the line&apos;s price in Line items. <Link href="/admin/sales-quotes/prices">Quote prices</Link></p>
                  </>)}
                </div>
              )}
              {!locked && v2 && (
                <div className="hero-card">
                  <h3>Quote setup</h3>
                  {act("setup", <>
                    <div className="field"><label htmlFor="q-plat">Software</label>
                      <select id="q-plat" name="platform" defaultValue={q.platform || "station"}>{PLATFORMS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select></div>
                    <div className="field"><label htmlFor="q-pros">Prospect type</label>
                      <select id="q-pros" name="prospect" defaultValue={q.prospect || "employer"}>{PROSPECTS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select>
                      <span className="fine">Picks the wording all through the quote. Employer quotes never use clinic language.</span></div>
                    <button className="btn btn-outline-dark btn-sm" type="submit">Save setup</button>
                  </>)}
                </div>
              )}
              {!locked && !v2 && (
                <div className="hero-card">
                  <h3>Layout</h3>
                  <p className="fine" style={{ textAlign: "left", margin: "0 0 8px" }}>This quote was made before the new quote design and keeps its original layout. Duplicate it to redo it in the new design.</p>
                  <details className="lp-more">
                    <summary>Edit this quote&apos;s HTML</summary>
                    {act("html", <>
                      <textarea name="html" rows={14} defaultValue={q.html} spellCheck={false} className="code-area" aria-label="Quote HTML" />
                      <button className="btn btn-outline-dark btn-sm" type="submit">Save HTML</button>
                    </>)}
                  </details>
                </div>
              )}
          </div>

          <div className="qb-body">
            <div className="qb-main">
              <form action="/api/admin/sales-quotes" method="post" id="qb-form">
                <input type="hidden" name="action" value="save" /><input type="hidden" name="quote" value={q.id} />
                <input type="hidden" name="back" value={`/admin/sales-quotes/${q.id}`} />
                <div className="hero-card">
                  <h2>Line items</h2>
                  <details className="qb-help"><summary>How line items work</summary><p className="fine" style={{ textAlign: "left" }}>Every product on the quote price list is a line here. Check Remove from quote to hide a line from the client; uncheck it to show it again. Rapid tests are priced per test and sold in boxes of 25: enter the quantity in boxes. Every line on the quote is shown to the client with its price, even at a quantity of 0, so they see their pricing for everything you selected. Use Remove from quote to hide a line. The client can change quantities of every priced one-time item (never below the minimum), but not software, included items or lab and MRO services, which are billed later, as used.</p></details>
                  <div style={{ overflowX: "auto" }}>
                    <table className="meet-table qb-items">
                      <thead><tr><th>Item</th><th>Billing</th><th>Price</th><th>Qty</th><th>Min</th><th title="The lead can change the quantity">Lead edits</th><th>Total</th><th title="Takes the line off the quote but keeps it and its price here">Remove from quote</th></tr></thead>
                      <tbody>
                        {!rows.length && <tr><td colSpan={8}>No items yet. Add products in Quote prices.</td></tr>}
                        {rows.map((r, n) => {
                          const head = (n === 0 || rows[n - 1].cat !== r.cat) && <span className="qb-cat">{catLabel(r.cat)}</span>;
                          const i = r.i;
                          return (
                          <tr key={i.id} className={i.excluded ? "qb-excl" : ""}>
                            <td>
                              {head}
                              <input name={`name_${i.id}`} defaultValue={i.name} maxLength={200} aria-label="Item name" disabled={locked} />
                              <input name={`desc_${i.id}`} defaultValue={i.description || ""} maxLength={500} placeholder="Description (optional)" aria-label="Description" className="qb-desc" disabled={locked} />
                            </td>
                            <td><select name={`billing_${i.id}`} defaultValue={i.billing} aria-label="Billing" disabled={locked}>{Object.entries(BILLING_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
                            <td><input name={`price_${i.id}`} defaultValue={(i.unit_cents / 100).toFixed(2)} inputMode="decimal" aria-label="Unit price" className="qb-num" disabled={locked} />{i.unit && <span className="fine"> /{i.unit}</span>}</td>
                            <td>{i.billing === "invoiced" ? <><input type="hidden" name={`qty_${i.id}`} value="0" /><span className="fine">n/a</span></> : <input name={`qty_${i.id}`} type="number" min={0} defaultValue={i.qty} aria-label="Quantity" className="qb-qty" disabled={locked} />}{packOf(i) > 1 && <span className="fine" style={{ display: "block" }}>boxes</span>}</td>
                            <td>{i.billing === "invoiced" ? <><input type="hidden" name={`min_${i.id}`} value="0" /><span className="fine">n/a</span></> : <input name={`min_${i.id}`} type="number" min={0} defaultValue={i.min_qty} aria-label="Minimum quantity" className="qb-qty" disabled={locked} />}</td>
                            <td style={{ textAlign: "center" }}><span className="fine">{leadCanEdit(i) ? "Yes" : "No"}</span></td>
                            <td className="qb-line">{i.excluded ? <span className="fine">Not on quote</span> : i.billing === "invoiced" ? <span className="fine">As used</span> : <>{money(lineCents(i))}{i.billing === "monthly" ? "/mo" : ""}{packOf(i) > 1 && <span className="fine" style={{ display: "block" }}>{i.qty} × box of {KIT_BOX}</span>}</>}</td>
                            <td style={{ textAlign: "center" }}><input type="checkbox" name={`del_${i.id}`} value="1" defaultChecked={!!i.excluded} aria-label={`Remove ${i.name} from the quote`} disabled={locked} />{i.excluded && <span className="qb-exctag">Removed</span>}</td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="qb-totals">
                    <span>One time: <strong>{money(t.once)}</strong></span>{t.shipping > 0 && <span>Shipping: <strong>{money(t.shipping)}</strong></span>}
                    <span>Monthly software: <strong>{money(t.monthly)}</strong></span>
                    <span>Due at acceptance: <strong>{money(t.dueToday)}</strong></span>
                  </div>
                </div>
              </form>
              {!locked && (
                <div className="qb-actionbar">
                  <span className="qb-ab-tot"><span>Due at acceptance</span><strong>{money(t.dueToday)}</strong><em>{money(t.once)} one time{t.shipping ? ` + ${money(t.shipping)} shipping` : ""}{t.monthly ? ` + ${money(t.saas)} ${t.term.months > 1 ? `per ${t.term.period}` : "first month"}` : ""}</em></span>
                  <span className="fine qb-ab-note">Save after changing lines or details. Totals update when you save.</span>
                  <div className="qb-acts">
                    <a href={`/quote/${q.token}?preview=1`} target="_blank" rel="noreferrer" className="btn btn-outline-dark btn-sm">View quote</a>
                    <button className="btn btn-primary btn-sm" type="submit" form="qb-form">Save changes</button>
                  </div>
                </div>
              )}
              {!locked && emailDraft && <QuoteEmailCard action="/api/admin/sales-quotes" quoteId={q.id} draft={emailDraft} resend={q.status !== "draft"} />}


              {!locked && (
                <div className="hero-card qb-addp">
                  <h2>Add a custom item</h2>
                  <p className="fine" style={{ textAlign: "left", marginTop: -6 }}>Every product on <a href="/admin/sales-quotes/prices">Quote prices</a> is already a line above. Add a custom line here for anything that isn&apos;t on the price list.</p>
                  <div className="qb-custom">
                    {act("add-item", <div className="qb-add">
                      <input name="custom_name" placeholder="Custom item name" maxLength={200} aria-label="Custom item name" />
                      <input name="custom_price" placeholder="Price" inputMode="decimal" aria-label="Custom item price" className="qb-num" />
                      <input name="custom_unit" placeholder="Unit (kit, month)" maxLength={40} aria-label="Unit" className="qb-num" />
                      <select name="custom_billing" aria-label="Billing" defaultValue="once">{Object.entries(BILLING_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                      {v2 && <select name="custom_section" aria-label="Section" defaultValue="services"><option value="services">Section 4, services</option><option value="software">Section 2, software and hardware</option></select>}
                      <button className="btn btn-outline-dark btn-sm" type="submit">Add</button>
                    </div>)}
                  </div>
                  {act("remove-empty", <button className="linkish" type="submit" style={{ marginTop: 10 }}>Remove every item with a quantity of 0</button>)}
                </div>
              )}


              {v2 && (
                <div className="hero-card">
                  <h2>Contracts and agreements</h2>
                  <p className="fine" style={{ textAlign: "left", marginTop: -6 }}>Section 5 of the quote. Signing the quote accepts every contract listed. Contracts that match the software, kits or services are added automatically. <Link href="/admin/sales-quotes/contracts">Contract library</Link></p>
                  {!contracts.length ? <p className="fine" style={{ textAlign: "left" }}>No contracts on this quote.</p> : (
                    <table className="meet-table"><tbody>{contracts.map((c) => (
                      <tr key={c.id}><td><a href={contractLink(c.id)} target="_blank" rel="noreferrer"><strong>{c.title}</strong></a><br /><span className="fine">Version {c.version} · {c.auto ? "added automatically" : "added by hand"}</span></td>
                        <td style={{ textAlign: "right" }}>{!locked && act("contract-remove", <><input type="hidden" name="contract" value={c.id} /><button className="linkish" type="submit">Remove</button></>)}</td></tr>
                    ))}</tbody></table>
                  )}
                  {!locked && addable.length > 0 && act("contract-add", <div className="qb-add" style={{ marginTop: 10 }}>
                    <label className="sr-only" htmlFor="q-ct">Add a contract</label>
                    <select id="q-ct" name="contract">{addable.map((c) => <option key={c.id} value={c.id}>{c.title} (v{c.version})</option>)}</select>
                    <button className="btn btn-outline-dark btn-sm" type="submit">Add to quote</button>
                  </div>)}
                </div>
              )}

              {!locked && (
                <div className="hero-card qb-ai">
                  <h2>Change it with AI</h2>
                  <p className="fine" style={{ textAlign: "left", marginTop: -6 }}>Describe the change. AI can rewrite wording, reorder sections, and change prices, quantities and items. Every change is saved as a version you can undo.</p>
                  {aiReady() ? act("ai", <>
                    <label className="sr-only" htmlFor="q-ai">What should change?</label>
                    <textarea id="q-ai" name="prompt" rows={3} required maxLength={4000} placeholder="Examples: Make the intro warmer and mention their 3 locations. Set every rapid kit to $4.25. Add 2 readers. Add a note that pricing is locked for 12 months." />
                    <button className="btn btn-primary" type="submit">Apply with AI</button>
                    <p className="fine" style={{ textAlign: "left", margin: 0 }}>Takes up to a minute. Review the preview before sending.</p>
                  </>) : <p className="form-error" style={{ margin: 0 }}>AI editing turns on once ANTHROPIC_API_KEY is set in Render.</p>}
                </div>
              )}

            </div>

            <div className="qb-extra">
              <div className="hero-card">
                <h3>Versions <span className="fine">· the last 5 are kept</span></h3>
                {!versions.length ? <p className="fine" style={{ textAlign: "left", margin: 0 }}>Saved changes show here.</p> : (
                  <ul className="qb-versions">
                    {versions.map((v) => (
                      <li key={v.id}>
                        <span><strong>{v.summary || "Saved"}</strong>{v.prompt && <em>&ldquo;{v.prompt.slice(0, 120)}&rdquo;</em>}<span className="fine">{fmtDate(v.created_at)}{v.by ? ` · ${v.by}` : ""}</span></span>
                        {!locked && act("restore", <><input type="hidden" name="version" value={v.id} /><button className="linkish" type="submit">Restore</button></>)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="hero-card">
                <h3>More</h3>
                {act("duplicate", <button className="linkish" type="submit">Duplicate into a new draft</button>)}
                {q.status === "draft" && act("delete", <button className="linkish" type="submit">Delete this draft</button>)}
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
