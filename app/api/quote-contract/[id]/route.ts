import { currentAccount } from "@/lib/auth";
import { sql } from "@/lib/db";
import { contractsForQuote, usableOn } from "@/lib/quoteContracts";
import { getQuoteByToken } from "@/lib/salesQuotes";

// A contract PDF from the quote contract library. Opened by a client from their quote (?t=<quote token>, only the
// contracts on that quote), by Labb admins, or by a CPP member for contracts shared with CPP members.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return new Response("Not found", { status: 404 });
  const token = new URL(req.url).searchParams.get("t") || "";
  let ok = false;
  if (token) {
    const data = await getQuoteByToken(token);
    if (data) ok = (await contractsForQuote(data.q, data.items)).some((c) => c.id === id);
  }
  if (!ok) {
    const me = await currentAccount();
    if (me?.role === "admin") ok = true;
    else if (me) {
      const [c] = await sql()<{ audience: "both" | "labb" | "cpp"; active: boolean }[]>`select audience, active from quote_contracts where id = ${id}`;
      ok = !!c?.active && usableOn(c, { member_id: me.id });
    }
  }
  if (!ok) return new Response("Not found", { status: 404 });
  const [c] = await sql()<{ filename: string; content_type: string; data: Buffer }[]>`select filename, content_type, data from quote_contracts where id = ${id}`;
  if (!c) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(c.data), {
    headers: {
      "Content-Type": c.content_type || "application/pdf",
      "Content-Disposition": `inline; filename="${c.filename.replace(/[^A-Za-z0-9._ -]/g, "_")}"`,
      "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff",
    },
  });
}
