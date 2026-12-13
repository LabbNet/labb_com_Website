import { currentAccount, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { sql } from "@/lib/db";
import { field, go } from "@/lib/http";
import { logLeadEvent, type LeadRow } from "@/lib/leads";
import { isSegment } from "@/lib/segments";
import {
  applyPlatform, cppCanQuote, createQuote, getQuote, isLockedStatus, isPaymentMode, isServiceLevel, partnerReprice, providerFrom, sendQuote, snapshot, syncCatalogLines,
} from "@/lib/salesQuotes";
import { setQuoteContract } from "@/lib/quoteContracts";
import { isPlatform, isProspect } from "@/lib/quoteDocument";
import { emailBookingInvite, fmtWhen, isKind, newToken, scheduleMemberMeeting } from "@/lib/meetings";

// CPP members build, price and send quotes to their own clients. Only quotes they own, for leads assigned to them.
export async function POST(req: Request) {
  const m = await currentAccount();
  if (!m) return go(req, "/login?next=/members/quotes");
  if (!(await sameOrigin())) return go(req, "/members/quotes");
  const fd = await req.formData();
  const action = field(fd, "action", 20);
  const db = sql();
  const flash = (msg: string, kind: "ok" | "error" = "ok") => setFlash(msg, kind, undefined, "/members");

  if (action === "create") {
    let leadId = field(fd, "lead", 20).replace(/\D/g, "");
    if (field(fd, "lead", 20) === "new") {
      // A new client company: added to the member's leads, then quoted.
      const company = field(fd, "company", 160), first = field(fd, "first_name", 80), last = field(fd, "last_name", 80);
      const email = field(fd, "email", 200).toLowerCase(), phone = field(fd, "phone", 30);
      const segment = field(fd, "segment", 40);
      if (!company || !first || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { await flash("Enter the company, a contact name and a valid email.", "error"); return go(req, "/members/quotes"); }
      if (!isSegment(segment) || !cppCanQuote(segment)) { await flash("CPP members quote employers, treatment centers and corrections agencies. Choose one of those.", "error"); return go(req, "/members/quotes"); }
      const [row] = await db<{ id: string }[]>`insert into leads (type, segment, first_name, last_name, email, phone, company, page, data, owner, partner_id, passed_at, passed_by)
        values ('partner-added', ${segment}, ${first}, ${last || null}, ${email}, ${phone || null}, ${company}, '/members/quotes', ${db.json({ addedBy: m.name, via: "quote" })}, 'partner', ${m.id}, now(), ${m.id}) returning id::text`;
      await logLeadEvent(row.id, "received", `Added by CPP member ${m.name} to send a quote`, { id: m.id, name: m.name });
      leadId = row.id;
    }
    const [lead] = leadId ? await db<LeadRow[]>`select * from leads where id = ${leadId} and partner_id = ${m.id} and owner = 'partner'` : [];
    if (!lead) { await flash("Pick one of your leads, or add a new client.", "error"); return go(req, "/members/quotes"); }
    // Only Labb quotes clinics and collection sites.
    if (!cppCanQuote(lead.segment)) { await flash("CPP members quote employers, treatment centers and corrections agencies only. Clinics and collection sites are quoted by Labb.", "error"); return go(req, "/members/quotes"); }
    const kind: "employer" | "custom" = field(fd, "kind", 20) === "custom" ? "custom" : "employer";
    const id = await createQuote(lead, kind, null, { id: m.id, name: m.name }, { memberId: m.id });
    await partnerReprice(id);
    await syncCatalogLines(id);
    await snapshot(id, m.id, null, "Quote created");
    return go(req, `/members/sales-quotes/${id}`);
  }

  const qid = field(fd, "quote", 20).replace(/\D/g, "");
  const data = qid ? await getQuote(qid) : null;
  if (!data || data.q.member_id !== m.id) return go(req, "/members/quotes");
  const { q, items } = data;
  const back = `/members/sales-quotes/${q.id}`;
  const locked = isLockedStatus(q.status);

  // Appointments from the quote: the member books a time on their own calendar, or emails a link to pick one.
  if (action === "appt" || action === "appt-link") {
    const [lead] = await db<LeadRow[]>`select * from leads where id = ${q.lead_id} and partner_id = ${m.id} and owner = 'partner' and not archived`;
    if (!lead) { await flash("This quote's client isn't one of your leads, so appointments can't be booked from it.", "error"); return go(req, back); }
    const [me] = await db<{ id: string; name: string; email: string; clinic: string | null; meeting_url: string | null; hours: number }[]>`
      select id, name, email, clinic, meeting_url, (select count(*)::int from meeting_hours h where h.member_id = members.id) as hours from members where id = ${m.id}`;
    if (!me?.hours) { await flash("Set your meeting hours on My calendar first, so there are times to pick.", "error"); return go(req, "/members/calendar"); }
    const who = m.clinic ? `${m.name} (${m.clinic})` : m.name;
    if (action === "appt-link") {
      const token = lead.book_token || newToken();
      const [fresh] = await db<LeadRow[]>`update leads set book_token = ${token}, meeting_host = ${m.id}, status = case when status = 'new' then 'contacted' else status end, updated_at = now()
        where id = ${lead.id} returning *`;
      const sent = await emailBookingInvite(fresh, { name: me.name, email: me.email, role: "member", clinic: me.clinic }, token);
      await logLeadEvent(lead.id, "prospect_emailed", sent ? `Link to pick a meeting time sent to ${lead.email} from quote ${q.id} by ${who}` : `Link to pick a meeting time to ${lead.email} did not send`, { id: m.id, name: who });
      await flash(sent ? `Emailed ${lead.email} a link to pick a time. You'll get an email when they book.` : `The email to ${lead.email} didn't send. Try again.`, sent ? "ok" : "error");
      return go(req, `${back}#appointments`);
    }
    const kind = field(fd, "kind", 20);
    const start = new Date(field(fd, "start", 40));
    if (!isKind(kind) || Number.isNaN(start.getTime())) { await flash("Choose the type of appointment and a time.", "error"); return go(req, `${back}#appointments`); }
    try {
      const r = await scheduleMemberMeeting(lead, me, { kind, start, note: field(fd, "note", 1000) || null, quoteId: String(q.id), by: { id: m.id, name: who } });
      await flash(`Booked ${fmtWhen(r.meeting.starts_at)}.${r.sent ? ` ${lead.email} was emailed an invite.` : " The invite email didn't send."}${r.onCalendar ? " It's on your calendar." : " A calendar file was emailed to you."}`, r.sent ? "ok" : "error");
    } catch (e) {
      await flash(e instanceof Error ? e.message : "That appointment couldn't be booked.", "error");
    }
    return go(req, `${back}#appointments`);
  }

  if (action === "save") {
    if (locked) { await flash("This quote is signed and can't be changed.", "error"); return go(req, back); }
    await snapshot(String(q.id), m.id, null, "Before edit");
    const pm = field(fd, "payment_mode", 20);
    const sl = field(fd, "service_level", 5);
    const expires = field(fd, "expires", 10);
    const v2 = q.design === "v2";
    // New quotes: Labb bills by card, or the member bills the client (signature only). CPP members don't quote clinics.
    const payMode = v2 ? (pm === "partner" ? "partner" : pm === "labb-card" ? "labb-card" : q.payment_mode) : isPaymentMode(pm) ? pm : q.payment_mode;
    const plat = field(fd, "platform", 10), pros = field(fd, "prospect", 10);
    const platform = v2 && isPlatform(plat) ? plat : q.platform || "station";
    const prospect = v2 && isProspect(pros) && pros !== "clinic" ? pros : q.prospect === "clinic" ? "employer" : q.prospect || "employer";
    const provider = v2 && fd.get("p_company") !== null ? providerFrom(fd) : q.provider ?? null;
    // The default title follows the platform; a title the member wrote is kept.
    const typed = field(fd, "title", 200) || q.title;
    const title = platform !== q.platform && /^(Labb Station quote|LabbHR drug testing program|LabbHR quote|Labb quote) for /.test(typed) ? typed.replace(/^.*? for /, `${platform === "hr" ? "LabbHR" : "Labb Station"} quote for `) : typed;
    await db.begin(async (tx) => {
      await tx`update sales_quotes set title = ${title},
        expires_on = ${/^\d{4}-\d{2}-\d{2}$/.test(expires) ? expires : q.expires_on},
        expires_manual = ${q.expires_manual || (/^\d{4}-\d{2}-\d{2}$/.test(expires) && expires !== new Date(q.expires_on).toISOString().slice(0, 10))},
        payment_mode = ${payMode}, platform = ${platform}, prospect = ${prospect}, provider = ${provider ? tx.json(provider as never) : null}, service_level = ${isServiceLevel(sl) ? sl : q.service_level},
        status = case when status = 'expired' and ${expires}::text > current_date::text then 'sent' else status end, updated_at = now() where id = ${q.id}`;
      for (const i of items) {
        const g = (k: string) => fd.get(`${k}_${i.id}`);
        if (g("price") === null) continue;
        const cents = Math.round(Number(String(g("price") ?? "").replace(/[^0-9.]/g, "")) * 100);
        const price = Number.isFinite(cents) && cents >= 0 ? cents : i.unit_cents;
        const costIn = String(g("cost") ?? "").replace(/[^0-9.]/g, "");
        const cost = costIn ? Math.round(Number(costIn) * 100) : null;
        const qty = i.billing === "invoiced" ? 0 : Math.max(0, Math.min(1_000_000, parseInt(String(g("qty") ?? "0"), 10) || 0));
        await tx`update sales_quote_items set unit_cents = ${price}, qty = ${qty}, min_qty = least(min_qty, ${qty}),
          cost_cents = ${g("cost") === null ? i.cost_cents ?? null : cost != null && Number.isFinite(cost) ? cost : null},
          adjustable = ${i.billing === "once" && price > 0}, excluded = ${g("del") === "1"} where id = ${i.id}`;
      }
    });
    if (v2 && platform !== q.platform) await applyPlatform(String(q.id), platform);
    await snapshot(String(q.id), m.id, null, "Edited by the CPP member");
    await flash("Quote saved.");
    return go(req, back);
  }

  if (action === "add-item" || action === "remove-item" || action === "contract-add" || action === "contract-remove") {
    if (locked) { await flash("This quote is signed and can't be changed.", "error"); return go(req, back); }
    if (action === "add-item") {
      // A Section 4 line the member provides: lab, MRO, background screening or another service.
      const name = field(fd, "custom_name", 200);
      const cents = Math.round(Number(field(fd, "custom_price", 20).replace(/[^0-9.]/g, "")) * 100);
      const billing = ["once", "monthly", "invoiced"].includes(field(fd, "custom_billing", 10)) ? field(fd, "custom_billing", 10) : "invoiced";
      if (!name || !Number.isFinite(cents) || cents < 0) { await flash("Enter the service name and its price.", "error"); return go(req, back); }
      const sort = Math.max(0, ...items.map((i) => i.sort)) + 10;
      await db`insert into sales_quote_items (quote_id, name, description, unit, unit_cents, qty, adjustable, billing, sort, category)
        values (${q.id}, ${name}, ${field(fd, "custom_desc", 500) || null}, ${field(fd, "custom_unit", 40) || null}, ${cents}, ${billing === "invoiced" ? 0 : 1}, ${billing !== "invoiced" && cents > 0}, ${billing}, ${sort}, 'other-services')`;
      await snapshot(String(q.id), m.id, null, `Added ${name}`);
      await flash(`${name} added to Section 4.`);
    } else if (action === "remove-item") {
      // Only lines the member added; price-list lines are hidden with Remove from quote instead.
      await db`delete from sales_quote_items where quote_id = ${q.id} and price_item_id is null and id = ${field(fd, "item", 20).replace(/\D/g, "") || "0"}`;
      await flash("Line deleted.");
    } else {
      const ok = await setQuoteContract(String(q.id), field(fd, "contract", 20), action === "contract-add", q, items);
      await flash(ok ? (action === "contract-add" ? "Contract added to the quote." : "Contract taken off the quote.") : "That contract isn't available for this quote.", ok ? "ok" : "error");
    }
    return go(req, back);
  }

  if (action === "send") {
    if (locked) return go(req, back);
    try {
      await sendQuote(String(q.id), { id: m.id, name: m.name }, { subject: field(fd, "subject", 200), message: String(fd.get("message") ?? "").slice(0, 5000) });
      await flash("Quote sent. Your client got an email with the link, and you'll get an email each time they open it.");
    } catch (e) { await flash(e instanceof Error ? e.message : "The quote didn't send.", "error"); }
    return go(req, back);
  }

  if (action === "delete") {
    if (q.status !== "draft") { await flash("Only drafts can be deleted.", "error"); return go(req, back); }
    await db`delete from sales_quotes where id = ${q.id} and member_id = ${m.id} and status = 'draft'`;
    await flash("Draft deleted.");
    return go(req, "/members/quotes");
  }
  return go(req, back);
}
