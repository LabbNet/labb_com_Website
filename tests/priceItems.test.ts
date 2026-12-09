import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET } from "@/app/api/freddy/price-items/route";
import { makePriceItem, resetDb } from "./helpers";

const S = "p".repeat(40);
const URL_ = "https://labb.test/api/freddy/price-items";
const call = (headers: Record<string, string> = {}) => GET(new Request(URL_, { headers }));

let saved: string | undefined;
beforeEach(async () => {
  saved = process.env.FREDDY_PRICE_LIST_SECRET;
  await resetDb();
});
afterEach(() => {
  if (saved === undefined) delete process.env.FREDDY_PRICE_LIST_SECRET;
  else process.env.FREDDY_PRICE_LIST_SECRET = saved;
});

describe("GET /api/freddy/price-items", () => {
  it("returns 503 not_configured with no secret set", async () => {
    delete process.env.FREDDY_PRICE_LIST_SECRET;
    const r = await call({ "X-Labb-Price-List-Secret": S });
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "not_configured" });
    expect(r.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns 503 not_configured with a short secret set", async () => {
    process.env.FREDDY_PRICE_LIST_SECRET = "short";
    const r = await call({ "X-Labb-Price-List-Secret": "short" });
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "not_configured" });
  });

  it("returns 401 unauthorized for a wrong or missing header", async () => {
    process.env.FREDDY_PRICE_LIST_SECRET = S;
    const wrong = await call({ "X-Labb-Price-List-Secret": S + "x" });
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: "unauthorized" });
    const missing = await call();
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({ error: "unauthorized" });
  });

  it("lists active items only, ordered by category, sort, name, without prices", async () => {
    process.env.FREDDY_PRICE_LIST_SECRET = S;
    const b = await makePriceItem({ category: "rapid-kits", name: "B cup", sku: "RK-B", unit: "test", sort: 10 });
    const a = await makePriceItem({ category: "rapid-kits", name: "A cup", sku: "RK-A", unit: "test", sort: 10 });
    const first = await makePriceItem({ category: "rapid-kits", name: "Z cup", sku: "RK-Z", unit: "test", sort: 5 });
    const saas = await makePriceItem({ category: "saas", name: "Software", sku: "SAAS", unit: "location", sort: 1 });
    const lab = await makePriceItem({ category: "lab-mro", name: "Lab test", sku: null, unit: null, sort: 99 });
    await makePriceItem({ category: "rapid-kits", name: "Old cup", sku: "RK-OLD", active: false, sort: 1 });

    const r = await call({ "X-Labb-Price-List-Secret": S });
    expect(r.status).toBe(200);
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    const body = (await r.json()) as { items: Record<string, unknown>[] };
    const row = (p: typeof a) => ({ id: Number(p.id), category: p.category, name: p.name, sku: p.sku, unit: p.unit });
    expect(body).toEqual({ items: [lab, first, a, b, saas].map(row) });
    expect(typeof body.items[0].id).toBe("number");
    for (const it of body.items) expect(Object.keys(it).sort()).toEqual(["category", "id", "name", "sku", "unit"]);
  });

  it("matches the contract example shape", async () => {
    process.env.FREDDY_PRICE_LIST_SECRET = S;
    await makePriceItem({ category: "rapid-kits", name: "12 panel cup", sku: "RK-12", unit: "test" });
    const r = await call({ "x-labb-price-list-secret": S });
    expect(await r.json()).toEqual({ items: [{ id: 1, category: "rapid-kits", name: "12 panel cup", sku: "RK-12", unit: "test" }] });
  });
});
