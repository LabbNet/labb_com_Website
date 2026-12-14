import { headers } from "next/headers";
import { currentAccount, recordAttempt, sameOrigin, tooManyAttempts } from "@/lib/auth";
import { stripeEnabled } from "@/lib/commerce";
import { sql } from "@/lib/db";
import { clientIp, field, go } from "@/lib/http";
import { leadName, logLeadEvent } from "@/lib/leads";
import { esc, emailLayout, sendMail } from "@/lib/mail";
import { sendOnboarding } from "@/lib/onboardingPdf";
import { AUTOPAY_CONSENT_TEXT, todayEt, usesHandoverFlow, validStartDate, ymd } from "@/lib/leadToClient";
import { startCardSetup } from "@/lib/leadToClientCard";
import { changeStartDate } from "@/lib/handoverJobs";
import { hasFirstShipment } from "@/lib/handover";
import { absoluteUrl, cppEmail } from "@/lib/site";
import { contractsForQuote } from "@/lib/quoteContracts";
import {
  billingFrom, billingHtml, countersign, getQuoteByToken, isCheckoutFlow, leadCanEdit, markPaid, PAYMENT_MODES, money, notifyRep, quoteCheckout, quoteNumber, quoteUrl, recordOpen, setQuantities, signatureHash, totals, shipRate } from "@/lib/salesQuotes";

// A lead's actions on their quote page: open it, change quantities, sign and pay.
export async function POST(req: Request) {
  const isJson = (req.headers.get("content-type") || "").includes("application/json");
  if (!(await sameOrigin())) return isJson ? Response.json({ error: "forbidden" }, { status: 403 }) : go(req, "/");
  if (isJson) {
    const b = (await req.json().catch(() => ({}))) as { token?: string; qty?: Record<string, number>; term?: string };
    const data = await getQuoteByToken(String(b.token || ""));
    if (!data) return Response.json({ error: "Quote not found." }, { status: 404 });
    const { q, items, lead: jl } = data;
    if (!["sent", "viewed"].includes(q.status) || new Date(q.expires_on) < new Date(new Date().toISOString().slice(0, 10))) return Response.json({ error: "This quote can't be changed." }, { status: 409 });
    const n = await setQuantities(q, items, b.qty || {}, b.term, jl);
    if (n) await logLeadEvent(q.lead_id, "quote", `Changed quantities on quote ${quoteNumber(q)}`, null);
    return Response.json({ ok: true, changed: n });
  }

  const fd = await req.formData();
  const token = field(fd, "token", 80);
  const data = await getQuoteByToken(token);
  if (!data) return go(req, "/");
  const { q, items, lead, rep } = data;
  const page = `/quote/${token}`;
  const cardPay = q.payment_mode === "labb-card" && stripeEnabled;
  const biller = q.payment_mode === "partner" ? rep?.clinic || rep?.name || "your Labb partner" : q.member_id ? "Labb" : "your Labb rep";
  const action = field(fd, "action", 20);
  const me = await currentAccount();
  const staff = me?.role === "admin" || (!!q.member_id && me?.id === q.member_id);
  const expired = new Date(q.expires_on) < new Date(new Date().toISOString().slice(0, 10));

  // After signing and paying (or saving the card): a note from the client to their sales rep.
  if (action === "comment") {
    const done = q.status === "paid" || q.status === "scheduled" || q.status === "started" || !!q.paid_at;
    const text = String(fd.get("comment") ?? "").replace(/\r/g, "").trim().slice(0, 3000);
    if (!done) return go(req, page);
    if (!text) return go(req, `${page}?e=comment#comment`);
    const key = `quote-comment:${q.id}`;
    if (tooManyAttempts(key, 10)) return go(req, `${page}?e=comment-limit#comment`);
    recordAttempt(key);
    const from = field(fd, "name", 120) || q.signed_name || leadName(lead);
    const html = `<p><strong>${esc(from)}</strong>${lead.company ? ` at ${esc(lead.company)}` : ""} left a comment on quote <strong>${esc(quoteNumber(q))}</strong> (${esc(q.title)}):</p>
      <blockquote style="margin:12px 0;padding:10px 14px;border-left:3px solid #CF743C;background:#f6f6f6">${esc(text).replace(/\n/g, "<br>")}</blockquote>
      <p>Reply to this email to answer them directly at ${esc(q.billing?.email || lead.email)}.</p>`;
    await notifyRep(q, { ...lead, email: q.billing?.email || lead.email }, `Comment from ${lead.company || leadName(lead)} on quote ${quoteNumber(q)}`, html).catch((e) => console.error("[quote] comment", e));
    await logLeadEvent(q.lead_id, "note", `Comment from the client on quote ${quoteNumber(q)}: ${text}`, null);
    return go(req, `${page}?commented=1#comment`);
  }

  if (action === "open") {
    if (!staff && q.status !== "draft") await recordOpen(q, lead);
    return go(req, `${page}?open=1`);
  }

  if (action === "accept") {
    if (!["sent", "viewed"].includes(q.status) || expired) return go(req, `${page}?open=1&e=closed`);
    const name = field(fd, "name", 120);
    const title = field(fd, "title", 120);
    const sig = String(fd.get("signature") ?? "");
    if (name.length < 3 || fd.get("agree") !== "1" || fd.get("esign") !== "1") return go(req, `${page}?open=1&e=sign#accept`);
    const billing = billingFrom(fd);
    if (!billing) return go(req, `${page}?open=1&e=billing#accept`);
    // Lead to client: a start date and the autopay consent, then the card is saved (nothing charged).
    const handover = usesHandoverFlow(q);
    const startDate = field(fd, "start_date", 10);
    if (handover && !validStartDate(startDate, todayEt())) return go(req, `${page}?open=1&e=start#accept`);
    if (handover && fd.get("autopay") !== "1") return go(req, `${page}?open=1&e=consent#accept`);
    const png = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sig) && sig.length < 300_000 ? sig : null;
    const h = await headers();
    // Lead to client: "Subscription only" leaves off exactly the items the lead could already change (leadCanEdit:
    // priced one-time items, whatever their category or adjustable flag; minimum quantities don't apply, owner ruling
    // 2026-12-13). Included (unpriced), monthly and invoiced lines stay. Labb sets up the first order with the client.
    // It needs a monthly plan left.
    const subOnly = handover && fd.get("subscription_only") === "1";
    const accepted = subOnly ? items.filter((i) => !leadCanEdit(i)) : items;
    const leftOff = items.filter((i) => !accepted.includes(i)).map((i) => String(i.id));
    // A first order for Labb to set up only when a product was left off (only fees left off: nothing to set up), and
    // whether a kept (included) product still ships (review W2).
    const firstOrder = subOnly && hasFirstShipment(items.filter((i) => !accepted.includes(i)));
    const keptShips = firstOrder && hasFirstShipment(accepted);
    if (subOnly && !accepted.some((i) => i.billing === "monthly" && i.qty > 0 && i.unit_cents > 0)) return go(req, `${page}?open=1&e=subonly#accept`);
    const t = totals(accepted, q.saas_term, shipRate(q));
    if (t.dueToday === 0 && !accepted.some((i) => i.billing === "invoiced")) return go(req, `${page}?open=1&e=empty#accept`);
    // The agreements in Section 5 are accepted with the quote: fixed on it as signed. Every agreement the form
    // listed is recorded, even when subscription only leaves the items that brought it in off for now.
    const contracts = q.design === "v2" ? (await contractsForQuote(q, items)).map(({ id, title, version, sha256 }) => ({ id, title, version, sha256 })) : [];
    const signedNow = await sql().begin(async (tx) => {
      const r = await tx`update sales_quotes set status = 'signed', signed_at = now(), signed_contracts = ${contracts.length ? sql().json(contracts as never) : null}, signed_name = ${name}, signed_title = ${title || null}, signature_png = ${png}, billing = ${sql().json(JSON.parse(JSON.stringify(billing)))},
      signed_ip = ${clientIp(h)}, signed_agent = ${(h.get("user-agent") || "").slice(0, 300)}, signed_hash = ${signatureHash(q, accepted, contracts)}, updated_at = now(),
      flow = ${handover ? "lead-to-client" : "checkout"}, start_date = ${handover ? startDate : null},
      consent_text = ${handover ? AUTOPAY_CONSENT_TEXT : null}, consent_at = case when ${handover}::boolean then now() end
      where id = ${q.id} and status in ('sent', 'viewed') returning id`;
      // Left off in the same transaction as the signature, so the quote page, PDF and handover show only what was accepted.
      if (subOnly && r.length && leftOff.length) await tx`update sales_quote_items set excluded = true where quote_id = ${q.id} and id in ${sql()(leftOff)} and not excluded`;
      return r.length > 0;
    });
    if (subOnly && signedNow) {
      const off = leftOff.length;
      await logLeadEvent(q.lead_id, "quote", `Accepted quote ${quoteNumber(q)} as subscription only: ${off} item${off === 1 ? "" : "s"} left off${firstOrder ? "; Labb sets up the first order with the client" : ""}`, null);
    }
    await countersign(String(q.id)).catch((e) => console.error("[quote] countersign", e));
    await sendOnboarding(token).catch((e) => console.error("[quote] onboarding sheet", e));
    if (handover) {
      // Nothing is charged at signing: the lead saves a card next, then the account is set up (LC-32);
      // billing, and any first shipment, start on the start date.
      await logLeadEvent(q.lead_id, "quote", `Signed quote ${quoteNumber(q)} as ${name}${title ? `, ${title}` : ""} (card to be saved; starts ${startDate})`, null);
      await notifyRep(q, lead, `Quote ${quoteNumber(q)} signed`, `<p><strong>${esc(leadName(lead))}</strong>${lead.company ? `, ${esc(lead.company)}` : ""} signed <strong>${esc(q.title)}</strong> as ${esc(name)}${title ? `, ${esc(title)}` : ""}.</p><p>Nothing is charged at signing; they're saving a card now. Their account is set up once the card is saved; billing starts on ${esc(startDate)}.</p>${!subOnly ? "" : keptShips ? "<p>They chose <strong>subscription only</strong>: the one-time items they could change were left off. Items you set on the quote stay on their order and ship on the start date. Set up the rest of their first order with them.</p>" : `<p>They chose <strong>subscription only</strong>: the one-time items they could change were left off.${firstOrder ? " Set up their first order with them." : ""}</p>`}${billingHtml(billing)}`);
      try { return Response.redirect(await startCardSetup({ ...q, billing, status: "signed", flow: "lead-to-client" }, lead), 303); } catch (e) { console.error("[quote] card setup", e); return go(req, `${page}?signed=1&e=card`); }
    }
    await logLeadEvent(q.lead_id, "quote", `Signed quote ${quoteNumber(q)} as ${name}${title ? `, ${title}` : ""} (due at acceptance ${money(t.dueToday)})`, null);
    await notifyRep(q, lead, `Quote ${quoteNumber(q)} signed`, `<p><strong>${esc(leadName(lead))}</strong>${lead.company ? `, ${esc(lead.company)}` : ""} signed <strong>${esc(q.title)}</strong> as ${esc(name)}${title ? `, ${esc(title)}` : ""}.</p><p>Due at acceptance: <strong>${money(t.dueToday)}</strong>. ${!t.dueToday ? "Nothing is due today." : cardPay ? "They're being sent to checkout now." : q.payment_mode === "partner" ? "You invoice the client for this amount." : "Labb will invoice the client for this amount."}</p>${billingHtml(billing)}`);
    if (q.member_id) await sendMail(cppEmail, `CPP quote ${quoteNumber(q)} signed`, emailLayout(`CPP quote ${quoteNumber(q)} signed`, `<p><strong>${esc(leadName(lead))}</strong>${lead.company ? `, ${esc(lead.company)}` : ""} signed <strong>${esc(q.title)}</strong> from ${esc(rep?.clinic || rep?.name || "a CPP member")}.</p><p>Due at acceptance: <strong>${money(t.dueToday)}</strong>. Payment: ${esc(PAYMENT_MODES.find((m) => m.value === q.payment_mode)?.label || "")}.</p>${billingHtml(billing)}`, { href: absoluteUrl(`/admin/sales-quotes/${q.id}`), label: "Open the quote" }), `CPP quote ${quoteNumber(q)} signed by ${leadName(lead)}. Due ${money(t.dueToday)}.`).catch(() => {});
    if (t.dueToday === 0) { await markPaid(String(q.id), 0, null); return go(req, `${page}?paid=1`); }
    if (!cardPay) {
      await sendMail(lead.email, `Quote signed: ${q.title}`, emailLayout("Thank you for signing", `<p>Hi ${esc(lead.first_name || "there")},</p><p>We received your signed quote ${quoteNumber(q)}. ${esc(biller.charAt(0).toUpperCase() + biller.slice(1))} will send an invoice for ${money(t.dueToday)} to finalize your order.</p>`, { href: quoteUrl(q.token), label: "View your quote" }), `We received your signed quote ${quoteNumber(q)}. ${biller} will send an invoice for ${money(t.dueToday)}.`);
      return go(req, `${page}?signed=1`);
    }
    try { return Response.redirect(await quoteCheckout({ ...q, billing }, items, lead), 303); } catch (e) { console.error("[quote] checkout", e); return go(req, `${page}?signed=1&e=pay`); }
  }

  // Lead to client: save the card for a signed quote whose card step didn't finish.
  if (action === "card") {
    if (q.status !== "signed" || q.flow !== "lead-to-client") return go(req, `${page}?open=1`);
    // A lead coming back after their start date passed starts today (ET) instead of a day already gone.
    const today = todayEt();
    const [moved] = await sql()<{ start_date: Date }[]>`update sales_quotes set start_date = ${today}::date, updated_at = now()
      where id = ${q.id} and status = 'signed' and flow = 'lead-to-client' and start_date < ${today}::date returning start_date`;
    if (moved) {
      await logLeadEvent(q.lead_id, "quote", `Quote ${quoteNumber(q)}: start date moved from ${q.start_date ? ymd(new Date(q.start_date)) : "none"} to ${today} (the date had passed before the card was saved)`, null);
      q.start_date = moved.start_date;
    }
    try { return Response.redirect(await startCardSetup(q, lead), 303); } catch (e) { console.error("[quote] card setup", e); return go(req, `${page}?signed=1&e=card`); }
  }

  // Lead to client: the lead moves their start date (the confirmation email's link), until the day comes.
  // After the handover the billing system confirms it (contract C5).
  if (action === "start-date") {
    const r = await changeStartDate(String(q.id), field(fd, "start_date", 10), "client");
    if (r.ok) return go(req, `${page}?scheduled=1`);
    return go(req, `${page}?scheduled=1&e=${r.error === "invalid_date" ? "start" : r.error === "try_later" ? "later" : "locked"}#start`);
  }

  if (action === "pay") {
    if (q.status !== "signed" || !cardPay || !isCheckoutFlow(q)) return go(req, `${page}?open=1`);
    try { return Response.redirect(await quoteCheckout(q, items, lead), 303); } catch (e) { console.error("[quote] checkout", e); return go(req, `${page}?signed=1&e=pay`); }
  }
  return go(req, page);
}
