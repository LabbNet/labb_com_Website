import { recordAttempt, sameOrigin, tooManyAttempts } from "@/lib/auth";
import { sql } from "@/lib/db";
import { clientIp, field, go } from "@/lib/http";
import { emailLayout, esc, sendMail } from "@/lib/mail";
import { isCheckoutFlow, money, payLink, quoteNumber, quoteUrl, shipRate, totals, type QuoteItem, type SalesQuote } from "@/lib/salesQuotes";

// "Email me my quote link": sends the visitor's quote links to the address the quote went to. Same answer
// whether or not a quote exists, so it reveals nothing. Signed and unpaid quotes link straight to payment.
export async function POST(req: Request) {
  if (!(await sameOrigin())) return go(req, "/quote-help");
  const fd = await req.formData();
  const email = field(fd, "email", 200).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return go(req, "/quote-help?e=1");
  const key = `quote-find:${clientIp(req.headers)}`;
  if (tooManyAttempts(key, 6)) return go(req, "/quote-help?sent=1");
  recordAttempt(key);
  const db = sql();
  const quotes = await db<SalesQuote[]>`
    select q.* from sales_quotes q join leads l on l.id = q.lead_id
    where (lower(l.email) = ${email} or lower(q.billing->>'email') = ${email})
      and q.status in ('sent', 'viewed', 'signed', 'paid', 'scheduled', 'started', 'handover_failed')
      and (q.status not in ('sent', 'viewed') or q.expires_on >= current_date)
    order by q.updated_at desc limit 10`;
  if (quotes.length) {
    const rows: string[] = [], text: string[] = [];
    for (const q of quotes) {
      const unpaid = q.status === "signed" && !q.paid_at;
      let due = "";
      if (unpaid) {
        const items = await db<QuoteItem[]>`select * from sales_quote_items where quote_id = ${q.id} and not excluded`;
        due = money(totals(items, q.saas_term, shipRate(q)).dueToday);
      }
      const isCard = q.payment_mode === "labb-card" && isCheckoutFlow(q);
      const href = unpaid && isCard ? payLink(q.token) : quoteUrl(q.token);
      const label = unpaid ? (isCard ? `Pay now (${due})` : "Finish your order") : "View your quote";
      rows.push(`<p><strong>${esc(q.title)}</strong> (${quoteNumber(q)})<br><a href="${href}" style="color:#CF743C">${esc(label)}</a></p>`);
      text.push(`${q.title} (${quoteNumber(q)}): ${label} ${href}`);
    }
    await sendMail(email, "Your Labb quote link", emailLayout("Your Labb quote", `<p>Here ${quotes.length === 1 ? "is the link to your quote" : "are the links to your quotes"}:</p>${rows.join("")}<p>Questions? Reply to this email or call (877) 868-9967.</p>`),
      `Your Labb ${quotes.length === 1 ? "quote" : "quotes"}:\n${text.join("\n")}`).catch((e) => console.error("[quote] find", e));
  }
  return go(req, "/quote-help?sent=1");
}
