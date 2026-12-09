import "server-only";
// Lead to client: what happens after a quote is scheduled. This task adds the confirmation email; the
// scheduled sender comes later. Client-facing text says "Labb", never the billing system's name.
import { esc, emailLayout } from "@/lib/mail";
import type { LeadRow } from "@/lib/leads";
import { quoteNumber, quoteUrl, termInfo, type SalesQuote } from "@/lib/salesQuotes";

/** Link in the confirmation email for moving the start date (until it arrives). */
export const startDateLink = (token: string) => `${quoteUrl(token)}?start=1#start`;

const longDate = (d: Date) => new Date(d).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Confirmation sent to the lead once their card is saved and the quote is scheduled. */
export function scheduledEmail(q: SalesQuote, lead: LeadRow): { subject: string; html: string; text: string } {
  const date = q.start_date ? longDate(q.start_date) : "your start date";
  const term = termInfo(q.saas_term);
  const link = startDateLink(q.token);
  const subject = `Your Labb account starts ${date}`;
  const paras = [
    `Hi ${lead.first_name || "there"},`,
    `Thank you for signing quote ${quoteNumber(q)}. Your card is saved. Nothing was charged.`,
    `Your Labb account starts on ${date}. That day we set up your account and email your login. From then on your card on file is billed: software billed ${term.value}, and equipment when it ships, with shipping at standard UPS rates. Taxes are added where they apply.`,
    `Need a different start date? You can change it until ${date}: ${link}`,
  ];
  const html = emailLayout(
    "Your card is saved",
    paras.map((p) => `<p>${esc(p)}</p>`).join(""),
    { href: link, label: "Change your start date" },
  );
  return { subject, html, text: paras.join("\n\n") };
}
