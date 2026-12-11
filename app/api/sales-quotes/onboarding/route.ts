import { currentAccount, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { sql } from "@/lib/db";
import { leadName, logLeadEvent } from "@/lib/leads";
import { go } from "@/lib/http";
import { onboardingFilename, onboardingPdf, sendOnboarding } from "@/lib/onboardingPdf";
import { getQuoteByToken, quoteNumber, type SalesQuote } from "@/lib/salesQuotes";

// Onboarding and shipping sheet for a signed quote: download it (GET) or email it to the onboarding team again (POST).
// Labb admins, and the CPP member who owns the quote, only.
async function load(id: string) {
  const me = await currentAccount();
  if (!me || !/^\d+$/.test(id)) return null;
  const [q] = await sql()<SalesQuote[]>`select * from sales_quotes where id = ${id}`;
  if (!q || !(me.role === "admin" || (q.member_id && q.member_id === me.id))) return null;
  return q.signed_at ? getQuoteByToken(q.token) : null;
}

export async function GET(req: Request) {
  const data = await load(new URL(req.url).searchParams.get("id") || "");
  if (!data) return new Response("Not found", { status: 404 });
  const { q, items, lead, rep } = data;
  const pdf = await onboardingPdf(q, items, lead, rep);
  return new Response(Buffer.from(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${onboardingFilename(q, lead.company || leadName(lead))}"`, "cache-control": "private, no-store" } });
}

export async function POST(req: Request) {
  if (!(await sameOrigin())) return go(req, "/");
  const fd = await req.formData();
  const id = String(fd.get("id") || "");
  const data = await load(id);
  if (!data) return go(req, "/");
  try { await sendOnboarding(data.q.token); await logLeadEvent(data.q.lead_id, "quote", `Resent the onboarding and shipping PDF for quote ${quoteNumber(data.q)}`, await currentAccount().then((m) => (m ? { id: m.id, name: m.name } : null))).catch(() => {}); await setFlash("Onboarding and shipping PDF sent to the order document recipients."); }
  catch (e) { console.error("[onboarding] resend", e); await setFlash("The onboarding sheet didn't send. Try again.", "error"); }
  const from = String(fd.get("from") || "");
  if (from.startsWith("lead:") && /^\d+$/.test(from.slice(5)) && from.slice(5) === String(data.q.lead_id)) return go(req, `/admin/leads/${data.q.lead_id}`);
  return go(req, data.q.member_id && from === "member" ? `/members/sales-quotes/${id}` : `/admin/sales-quotes/${id}`);
}
