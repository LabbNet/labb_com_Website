import { currentMember, sameOrigin } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { sql } from "@/lib/db";
import { leadName } from "@/lib/leads";
import { go } from "@/lib/http";
import { onboardingFilename, onboardingPdf, sendOnboarding } from "@/lib/onboardingPdf";
import { getQuoteByToken, type SalesQuote } from "@/lib/salesQuotes";

// Onboarding and shipping sheet for a signed quote: download it (GET) or email it to the onboarding team again (POST).
// Labb admins, and the CPP member who owns the quote, only.
async function load(id: string) {
  const me = await currentMember();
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
  try { await sendOnboarding(data.q.token); await setFlash("Onboarding sheet sent to the onboarding team."); }
  catch (e) { console.error("[onboarding] resend", e); await setFlash("The onboarding sheet didn't send. Try again.", "error"); }
  return go(req, data.q.member_id && String(fd.get("from")) === "member" ? `/members/sales-quotes/${id}` : `/admin/sales-quotes/${id}`);
}
