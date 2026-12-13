import type { Metadata } from "next";
import { BillingRecord } from "@/components/BillingRecord";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/AdminBar";
import { MemberQuoteLines } from "@/components/MemberQuoteLines";
import { QuoteEmailCard } from "@/components/QuoteEmailCard";
import { readFlash } from "@/lib/admin";
import { currentAccount } from "@/lib/auth";
import { sql } from "@/lib/db";
import { addableContracts, contractLink, contractsForQuote } from "@/lib/quoteContracts";
import { PLATFORMS, PROSPECTS, docSectionOf, type Provider } from "@/lib/quoteDocument";
import { leadName, type LeadRow } from "@/lib/leads";
import { AppointmentPicker } from "@/components/AppointmentPicker";
import { connectionFor, providerLabel } from "@/lib/calendarConnect";
import { fmtWhen, kindInfo, MEETING_KINDS, MEMBER_MINUTES, memberSlots } from "@/lib/meetings";
import {
  getQuote, memberCosts, quoteEmailDraft, QUOTE_SECTIONS, sectionOf, shownDescription, money, PAYMENT_MODES, QUOTE_STATUS, quoteNumber, SERVICE_LEVELS, syncCatalogLines, totals, shipRate, isLockedStatus, type ServiceLevel } from "@/lib/salesQuotes";

export const metadata: Metadata = { title: "Quote", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// A CPP member's quote for their client: prices, quantities, payment terms, send.
export default async function MemberSalesQuote({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = (await currentAccount())!;
  const [own] = await sql()<{ id: string }[]>`select id::text from sales_quotes where id = ${/^\d+$/.test(id) ? id : "0"} and member_id = ${m.id}`;
  if (!own) notFound();
  await syncCatalogLines(id);
  const data = await getQuote(id);
  if (!data) notFound();
  const { q, items } = data;
  const level: ServiceLevel = q.service_level === "sl3" ? "sl3" : "sl1";
  const [[lead], costs, flash, [me]] = await Promise.all([
    sql()<LeadRow[]>`select * from leads where id = ${q.lead_id}`,
    memberCosts(level),
    readFlash(),
    sql()<{ logo_png: string | null; clinic: string | null; phone: string | null }[]>`select logo_png, clinic, phone from members where id = ${m.id}`,
  ]);
  if (!lead) notFound();
  const t = totals(items, q.saas_term, shipRate(q));
  const emailDraft = await quoteEmailDraft(id);
  const locked = isLockedStatus(q.status);
  // Appointments with this client: only for the member's own leads, with meeting hours set.
  const ownLead = lead.owner === "partner" && lead.partner_id === m.id;
  const [[hrs], appts, conn] = await Promise.all([
    sql()<{ n: number }[]>`select count(*)::int as n from meeting_hours where member_id = ${m.id}`,
    sql()<{ id: string; starts_at: Date; kind: string; room_url: string; on_cal: boolean }[]>`select id::text, starts_at, kind, room_url, (cal_event_id is not null) as on_cal
      from lead_meetings where lead_id = ${lead.id} and host_id = ${m.id} and status = 'booked' and ends_at > now() order by starts_at`,
    connectionFor(m.id),
  ]);
  const apptKinds = ownLead && hrs?.n ? await Promise.all(MEETING_KINDS.map(async (k) => ({
    value: k.value, label: k.value === "close" ? "Quote review" : k.label, minutes: MEMBER_MINUTES[k.value],
    slots: (await memberSlots(m.id, MEMBER_MINUTES[k.value])).slice(0, 400).map((d) => d.toISOString()),
  }))) : [];
  const v2 = q.design === "v2";
  const contracts = v2 ? await contractsForQuote(q, items) : [];
  const addable = v2 && !locked ? await addableContracts(q, contracts) : [];
  const prov: Provider = q.provider || {};
  const customSvc = items.filter((i) => !i.price_item_id && docSectionOf(i) === "services");
  const expires = new Date(q.expires_on).toISOString().slice(0, 10);
  const lines = items.map((i) => ({
    id: String(i.id), name: i.name, description: shownDescription(i) || null, section: QUOTE_SECTIONS.find((x) => x.key === sectionOf(i))!.title, sectionOrder: QUOTE_SECTIONS.findIndex((x) => x.key === sectionOf(i)), category: i.category, unit: i.unit, billing: i.billing,
    price: i.unit_cents, qty: i.qty, excluded: !!i.excluded, msrp: i.msrp_cents ?? null, custom: !i.price_item_id,
    linkedCost: i.price_item_id ? costs.get(String(i.price_item_id)) ?? null : null, ownCost: i.cost_cents ?? null,
  })).map((l, n) => ({ ...l, n })).sort((a, b) => a.sectionOrder - b.sectionOrder || a.n - b.n);
  const act = (action: string, children: React.ReactNode) => (
    <form action="/api/members/sales-quotes" method="post"><input type="hidden" name="action" value={action} /><input type="hidden" name="quote" value={q.id} />{children}</form>
  );

  return (
    <section className="section qb" style={{ paddingTop: 24 }}>
      <div className="wrap">
        <p style={{ margin: "0 0 12px" }}><Link href="/members/quotes">&larr; My quotes</Link></p>
        <Flash flash={flash} />
        <header className="qb-head">
          <div>
            <span className="lp-eyebrow">{quoteNumber(q)} · quote from {me?.clinic || m.name}</span>
            <h1>{q.title}</h1>
            <p className="lp-org">{leadName(lead)}{lead.company ? `, ${lead.company}` : ""} · {lead.email}</p>
            <p className="lp-chips"><span className={`qs qs-${q.status}`}>{QUOTE_STATUS[q.status]}</span>
              {q.sent_at && <span className="tag plain">Sent {new Date(q.sent_at).toLocaleDateString("en-US")}</span>}
              <span className="tag plain">{q.open_count ? `Opened ${q.open_count}×` : "Not opened yet"}</span>
              <span className="tag plain">{PAYMENT_MODES.find((p) => p.value === q.payment_mode)?.short} collects payment</span></p>
            {locked && <p style={{ marginTop: 8 }}>Signed by <strong>{q.signed_name}</strong>{q.signed_title ? `, ${q.signed_title}` : ""}{q.signed_at ? ` on ${new Date(q.signed_at).toLocaleDateString("en-US")}` : ""}.</p>}
            {locked && <BillingRecord b={q.billing} />}
            {locked && <p><a className="btn btn-outline-dark btn-sm" href={`/api/sales-quotes/onboarding?id=${q.id}`} target="_blank" rel="noreferrer">Onboarding and shipping PDF</a></p>}
          </div>
          <div className="qb-due">
            <span>Due at acceptance</span><strong>{money(t.dueToday)}</strong>
            <em>{money(t.once)} one time{t.shipping ? ` + ${money(t.shipping)} shipping` : ""}{t.monthly ? ` + ${money(t.monthly)} first month of software` : ""}</em>
            <a href={`/quote/${q.token}?preview=1`} target="_blank" rel="noreferrer" className="btn btn-primary btn-sm qb-view">View quote</a>
          </div>
        </header>

        {!v2 && !me?.logo_png && (
          <p className="hero-card" style={{ textAlign: "left", padding: "12px 16px" }}>Your quotes show your company name next to the Labb logo. <Link href="/members/quotes#branding">Add your logo</Link> to show it instead.</p>
        )}

        {act("save", <>
          <div className="hero-card">
            <h2>Quote settings</h2>
            <div className="qb-fields">
              <div className="field qb-wide"><label htmlFor="mq-title">Title</label><input id="mq-title" name="title" defaultValue={q.title} maxLength={200} disabled={locked} /></div>
              <div className="field"><label htmlFor="mq-exp">Valid until</label><input id="mq-exp" name="expires" type="date" defaultValue={expires} disabled={locked} />{q.status === "draft" && !q.expires_manual && <span className="fine">Becomes 30 days from the send date unless you change it.</span>}</div>
              {v2 ? <>
                <div className="field"><label htmlFor="mq-plat">Software</label>
                  <select id="mq-plat" name="platform" defaultValue={q.platform || "station"} disabled={locked}>{PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select></div>
                <div className="field"><label htmlFor="mq-pros">Prospect type</label>
                  <select id="mq-pros" name="prospect" defaultValue={q.prospect === "other" ? "other" : "employer"} disabled={locked}>{PROSPECTS.map((p) => <option key={p.value} value={p.value} disabled={p.value === "clinic"}>{p.label}{p.value === "clinic" ? " (quoted by Labb)" : ""}</option>)}</select>
                  <span className="fine">Picks the wording all through the quote. Clinics are quoted by Labb only.</span></div>
                <div className="field"><label htmlFor="mq-pay">Who is billing the client?</label>
                  <select id="mq-pay" name="payment_mode" defaultValue={q.payment_mode === "partner" ? "partner" : "labb-card"} disabled={locked}>
                    <option value="labb-card">Labb: the client pays Labb by credit card when they sign</option>
                    <option value="partner">I am (the CPP member): the client only signs</option>
                  </select></div>
              </> : (
              <div className="field"><label htmlFor="mq-pay">Payment at acceptance</label>
                <select id="mq-pay" name="payment_mode" defaultValue={q.payment_mode} disabled={locked}>{PAYMENT_MODES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select></div>
              )}
              <div className="field"><label htmlFor="mq-sl">Your cost from</label>
                <select id="mq-sl" name="service_level" defaultValue={level} disabled={locked}>{SERVICE_LEVELS.map((s) => <option key={s.value} value={s.value}>{s.label} pricing</option>)}</select></div>
            </div>
          </div>
          {v2 && (
            <div className="hero-card">
              <h2>Provider information</h2>
              <p className="fine" style={{ textAlign: "left", marginTop: -6 }}>Section 1 of the quote. Your company is listed as Labb Authorized Channel Partner. These details fill in by themselves on your next quote. {me?.logo_png ? "Your logo shows with your countersignature on the last page." : <><Link href="/members/quotes#branding">Add your logo</Link> to show it with your countersignature.</>}</p>
              <div className="qb-fields">
                <div className="field qb-wide"><label htmlFor="p-co">Company name</label><input id="p-co" name="p_company" defaultValue={prov.company || ""} maxLength={160} disabled={locked} /></div>
                <div className="field qb-wide"><label htmlFor="p-ad">Street address</label><input id="p-ad" name="p_address" defaultValue={prov.address || ""} maxLength={160} disabled={locked} /></div>
                <div className="field"><label htmlFor="p-ci">City</label><input id="p-ci" name="p_city" defaultValue={prov.city || ""} maxLength={100} disabled={locked} /></div>
                <div className="field"><label htmlFor="p-st">State</label><input id="p-st" name="p_state" defaultValue={prov.state || ""} maxLength={2} disabled={locked} /></div>
                <div className="field"><label htmlFor="p-zi">ZIP</label><input id="p-zi" name="p_zip" defaultValue={prov.zip || ""} maxLength={10} disabled={locked} /></div>
                <div className="field"><label htmlFor="p-cn">Contact name</label><input id="p-cn" name="p_contact" defaultValue={prov.contact || ""} maxLength={120} disabled={locked} /></div>
                <div className="field"><label htmlFor="p-ph">Phone</label><input id="p-ph" name="p_phone" defaultValue={prov.phone || ""} maxLength={30} disabled={locked} /></div>
                <div className="field"><label htmlFor="p-em">Email</label><input id="p-em" name="p_email" type="email" defaultValue={prov.email || ""} maxLength={160} disabled={locked} /></div>
                <div className="field qb-wide"><label htmlFor="p-ab">About your company (optional)</label><textarea id="p-ab" name="p_about" rows={3} defaultValue={prov.about || ""} maxLength={1200} disabled={locked} placeholder="A short paragraph for the client" /></div>
              </div>
            </div>
          )}
          <div className="hero-card">
            <h2>Line items</h2>
            <p className="fine" style={{ textAlign: "left", marginTop: -6 }}>Your cost comes from your CPP pricing. Enter the price you charge your client; the margin updates as you type. Rapid tests are priced per test and sold in boxes of 25. Every line is shown to your client with its price unless you check Remove from quote. Your client can change quantities of kits and equipment, but not software.</p>
            <MemberQuoteLines lines={lines} locked={locked} />
          </div>
          {!locked && <div className="qb-savebar"><button className="btn btn-primary" type="submit">Save changes</button><span className="fine">Save before you view or send the quote.</span></div>}
        </>)}

        {v2 && !locked && (
          <div className="hero-card">
            <h2>Add a line item to Section 4</h2>
            <p className="fine" style={{ textAlign: "left", marginTop: -6 }}>Lab, MRO, background screening or any other service you provide. Your client sees it like any other line.</p>
            {act("add-item", <div className="qb-add" style={{ flexWrap: "wrap" }}>
              <input name="custom_name" placeholder="Service name" maxLength={200} aria-label="Service name" required style={{ minWidth: 220, flex: 2 }} />
              <input name="custom_desc" placeholder="Description (optional)" maxLength={500} aria-label="Description" style={{ minWidth: 200, flex: 2 }} />
              <input name="custom_price" placeholder="Price" inputMode="decimal" aria-label="Price" className="qb-num" required />
              <input name="custom_unit" placeholder="Per (test, visit)" maxLength={40} aria-label="Per" className="qb-num" />
              <select name="custom_billing" aria-label="Billing" defaultValue="invoiced"><option value="invoiced">Billed as used</option><option value="once">One time</option><option value="monthly">Monthly</option></select>
              <button className="btn btn-outline-dark btn-sm" type="submit">Add to quote</button>
            </div>)}
            {customSvc.length > 0 && <ul className="qb-versions" style={{ marginTop: 10 }}>{customSvc.map((i) => (
              <li key={i.id}><span><strong>{i.name}</strong><span className="fine">{i.unit_cents ? `$${(i.unit_cents / 100).toFixed(2)}` : "No price"}{i.unit ? ` per ${i.unit}` : ""}</span></span>
                {act("remove-item", <><input type="hidden" name="item" value={i.id} /><button className="linkish" type="submit">Delete</button></>)}</li>
            ))}</ul>}
          </div>
        )}

        {v2 && (
          <div className="hero-card">
            <h2>Contracts and agreements</h2>
            <p className="fine" style={{ textAlign: "left", marginTop: -6 }}>Section 5 of the quote. Signing the quote accepts every contract listed. Contracts that match the quote are added automatically; add others from the Labb contract library.</p>
            {!contracts.length ? <p className="fine" style={{ textAlign: "left" }}>No contracts on this quote.</p> : (
              <ul className="qb-versions">{contracts.map((c) => (
                <li key={c.id}><span><a href={contractLink(c.id)} target="_blank" rel="noreferrer"><strong>{c.title}</strong></a><span className="fine">Version {c.version} · {c.auto ? "added automatically" : "added by you"}</span></span>
                  {!locked && act("contract-remove", <><input type="hidden" name="contract" value={c.id} /><button className="linkish" type="submit">Remove</button></>)}</li>
              ))}</ul>
            )}
            {!locked && addable.length > 0 && act("contract-add", <div className="qb-add" style={{ marginTop: 10 }}>
              <label className="sr-only" htmlFor="mq-ct">Add a contract</label>
              <select id="mq-ct" name="contract">{addable.map((c) => <option key={c.id} value={c.id}>{c.title} (v{c.version})</option>)}</select>
              <button className="btn btn-outline-dark btn-sm" type="submit">Add to quote</button>
            </div>)}
          </div>
        )}

        {ownLead && (
          <div className="hero-card" id="appointments">
            <h2>Schedule an appointment</h2>
            <p className="fine" style={{ textAlign: "left", marginTop: -6 }}>With {leadName(lead)}, {lead.email}. {conn
              ? <>Times already busy on your {providerLabel(conn.provider)} are hidden, and what you book is added to it.</>
              : <><a href="/members/calendar#connect">Connect your calendar</a> so busy times are hidden and appointments land on it.</>}</p>
            {appts.length > 0 && <ul className="qb-versions" style={{ marginBottom: 14 }}>{appts.map((a) => (
              <li key={a.id}><span><strong>{fmtWhen(a.starts_at)}</strong><span className="fine">{kindInfo(a.kind).value === "close" ? "Quote review" : kindInfo(a.kind).label}{a.on_cal ? " · on your calendar" : ""} · <a href={a.room_url} target="_blank" rel="noreferrer">video link</a></span></span>
                <form action="/api/members/calendar" method="post"><input type="hidden" name="action" value="cancel" /><input type="hidden" name="meeting" value={a.id} /><input type="hidden" name="back" value={`/members/sales-quotes/${q.id}#appointments`} /><button className="linkish" type="submit">Cancel</button></form></li>
            ))}</ul>}
            {!hrs?.n ? <p className="fine" style={{ textAlign: "left" }}>Set your meeting hours on <a href="/members/calendar">My calendar</a> first, so there are times to pick.</p> : (
              <>
                <AppointmentPicker quoteId={String(q.id)} kinds={apptKinds} />
                <div className="appt-actions">
                  <span className="fine">Rather let them choose?</span>
                  {act("appt-link", <button className="linkish" type="submit">Email {lead.first_name || "them"} a link to pick a time</button>)}
                </div>
              </>
            )}
          </div>
        )}

        {!locked && emailDraft && <QuoteEmailCard action="/api/members/sales-quotes" quoteId={q.id} draft={emailDraft} resend={q.status !== "draft"}
          extra={<><a className="btn btn-outline-dark" href={`/quote/${q.token}?preview=1`} target="_blank" rel="noreferrer">View quote</a></>} />}
        {!locked && q.status === "draft" && act("delete", <button className="linkish" type="submit">Delete draft</button>)}
      </div>
    </section>
  );
}
