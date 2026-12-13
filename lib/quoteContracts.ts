import "server-only";
import { createHash } from "node:crypto";
import { sql } from "@/lib/db";

// ---- Contract library for quotes (Section 5, Contracts and agreements) ----
// Labb uploads each agreement once. Who can use it (Labb admins, CPP members or both) and when it's added to a
// quote by itself (when the quote includes Labb Station, LabbHR, test kits or services, or when a CPP member bills
// the client) are set per contract. Whoever builds a quote can add more from the library or take one off.
// Signing the quote accepts every contract on it; the list is fixed on the quote when the client signs.

export const CONTRACT_AUDIENCES = [
  { value: "both", label: "Labb admins and CPP members" },
  { value: "labb", label: "Labb admins only" },
  { value: "cpp", label: "CPP members only" },
] as const;
export type ContractAudience = (typeof CONTRACT_AUDIENCES)[number]["value"];
export const isContractAudience = (v: unknown): v is ContractAudience => CONTRACT_AUDIENCES.some((a) => a.value === v);

export const CONTRACT_RULES = [
  { value: "", label: "Never, added by hand" },
  { value: "station", label: "Labb Station" },
  { value: "hr", label: "LabbHR" },
  { value: "kits", label: "Rapid test kits" },
  { value: "services", label: "Lab, MRO or background services" },
  { value: "cpp-billing", label: "A CPP member bills the client" },
] as const;
export type ContractRule = (typeof CONTRACT_RULES)[number]["value"];
export const isContractRule = (v: unknown): v is ContractRule => CONTRACT_RULES.some((a) => a.value === v);
export const audienceLabel = (v: string) => CONTRACT_AUDIENCES.find((a) => a.value === v)?.label ?? v;
export const ruleLabel = (v: string) => CONTRACT_RULES.find((a) => a.value === v)?.label ?? "Never, added by hand";

export type LibraryContract = {
  id: string; title: string; version: string; filename: string; size_bytes: number; sha256: string;
  audience: ContractAudience; auto_rule: ContractRule; active: boolean; created_at: Date; updated_at: Date; uploaded_by_name?: string | null;
};
export type QuoteContract = Pick<LibraryContract, "id" | "title" | "version" | "sha256"> & { auto: boolean };
export type SignedContract = { id: string; title: string; version: string; sha256: string };

type QuoteLike = { id: string | number; member_id: string | null; platform?: string | null; payment_mode?: string | null; signed_contracts?: SignedContract[] | null; status?: string };
type ItemLike = { category?: string | null; billing: string; qty: number; excluded?: boolean };

export async function listContracts(opts: { activeOnly?: boolean } = {}) {
  return sql()<LibraryContract[]>`
    select c.id::text, c.title, c.version, c.filename, c.size_bytes, c.sha256, c.audience, c.auto_rule, c.active, c.created_at, c.updated_at, m.name as uploaded_by_name
    from quote_contracts c left join members m on m.id = c.uploaded_by
    where (${!opts.activeOnly} or c.active) order by c.active desc, c.title, c.created_at desc`;
}

// Who may put a contract on this quote: Labb's quotes use "both" and "labb", CPP member quotes "both" and "cpp".
export const usableOn = (c: Pick<LibraryContract, "audience">, q: Pick<QuoteLike, "member_id">) => c.audience === "both" || c.audience === (q.member_id ? "cpp" : "labb");

// Whether a contract's automatic rule matches what's on the quote.
export function ruleMatches(rule: string, q: QuoteLike, items: ItemLike[]) {
  const live = items.filter((i) => !i.excluded);
  switch (rule) {
    case "station": return (q.platform || "station") === "station";
    case "hr": return q.platform === "hr";
    case "kits": return live.some((i) => i.category === "rapid-kits");
    case "services": return live.some((i) => i.billing === "invoiced" || i.category === "lab-mro" || i.category === "other-services");
    case "cpp-billing": return !!q.member_id && q.payment_mode === "partner";
    default: return false;
  }
}

// The contracts on a quote. A signed quote shows what was signed; otherwise the library's automatic matches
// plus the ones added by hand, minus the ones taken off.
export async function contractsForQuote(q: QuoteLike, items: ItemLike[]): Promise<QuoteContract[]> {
  if (q.signed_contracts && Array.isArray(q.signed_contracts)) return q.signed_contracts.map((c) => ({ ...c, auto: false }));
  const db = sql();
  const [lib, picks] = await Promise.all([
    db<LibraryContract[]>`select id::text, title, version, sha256, audience, auto_rule, active from quote_contracts where active order by title`,
    db<{ contract_id: string; mode: "add" | "remove" }[]>`select contract_id::text, mode from sales_quote_contracts where quote_id = ${String(q.id)}`,
  ]);
  const mode = new Map(picks.map((p) => [p.contract_id, p.mode]));
  return lib
    .filter((c) => usableOn(c, q))
    .map((c) => ({ c, auto: ruleMatches(c.auto_rule, q, items) }))
    .filter(({ c, auto }) => mode.get(c.id) !== "remove" && (auto || mode.get(c.id) === "add"))
    .map(({ c, auto }) => ({ id: c.id, title: c.title, version: c.version, sha256: c.sha256, auto }));
}

// Library contracts the builder can still add to this quote.
export async function addableContracts(q: QuoteLike, on: QuoteContract[]) {
  const lib = await sql()<LibraryContract[]>`select id::text, title, version, audience from quote_contracts where active order by title`;
  return lib.filter((c) => usableOn(c, q) && !on.some((o) => o.id === c.id));
}

// Add or take off a contract on a draft or sent quote.
export async function setQuoteContract(quoteId: string, contractId: string, on: boolean, q: QuoteLike, items: ItemLike[]) {
  const db = sql();
  const [c] = await db<LibraryContract[]>`select id::text, audience, auto_rule from quote_contracts where id = ${/^\d+$/.test(contractId) ? contractId : "0"} and active`;
  if (!c || !usableOn(c, q)) return false;
  const auto = ruleMatches(c.auto_rule, q, items);
  if (on === auto) await db`delete from sales_quote_contracts where quote_id = ${quoteId} and contract_id = ${c.id}`;
  else await db`insert into sales_quote_contracts (quote_id, contract_id, mode) values (${quoteId}, ${c.id}, ${on ? "add" : "remove"})
    on conflict (quote_id, contract_id) do update set mode = excluded.mode`;
  return true;
}

export const contractHash = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");
export const contractLink = (id: string, token?: string) => `/api/quote-contract/${id}${token ? `?t=${encodeURIComponent(token)}` : ""}`;
