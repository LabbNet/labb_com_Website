// Contract C4: Labb's billing system reads the active quote price list for its product picker.
// Read only. Prices are never sent. Header X-Labb-Price-List-Secret must match FREDDY_PRICE_LIST_SECRET.
import { sql } from "@/lib/db";
import { checkSecret, secretError } from "@/lib/sharedSecret";

export const dynamic = "force-dynamic";

type PriceListItem = { id: number; category: string; name: string; sku: string | null; unit: string | null };

export async function GET(req: Request): Promise<Response> {
  const check = checkSecret(process.env.FREDDY_PRICE_LIST_SECRET, req.headers.get("x-labb-price-list-secret"));
  if (check !== "ok") return secretError(check);
  const items = await sql()<PriceListItem[]>`
    select id::int as id, category, name, sku, unit
    from quote_price_items where active order by category, sort, name`;
  return Response.json(
    { items: items.map((i) => ({ id: i.id, category: i.category, name: i.name, sku: i.sku, unit: i.unit })) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
