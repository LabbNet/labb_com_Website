// Test fixtures for the local test database. Made-up data only.
import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import type { Member } from "@/lib/auth";
import type { LeadRow } from "@/lib/leads";
import { billingFor, type PriceRow, type QuoteItem, type SalesQuote } from "@/lib/salesQuotes";
import { TEST_DB_NAME } from "./dbGuard";

type MemberOver = Partial<{ name: string; email: string; role: string; status: string }>;

const uniq = () => randomBytes(4).toString("hex");

async function insertMember(role: string, over: MemberOver = {}): Promise<Member> {
  const u = uniq();
  const email = over.email ?? `${role}-${u}@example.test`;
  const [m] = await sql()<Member[]>`
    insert into members (username, email, name, role, status)
    values (${`${role}_${u}`}, ${email}, ${over.name ?? `Test ${role} ${u}`},
            ${over.role ?? role}, ${over.status ?? "active"})
    returning *`;
  return m;
}

/** An active admin unless overridden. */
export function makeAdmin(over?: MemberOver): Promise<Member> {
  return insertMember("admin", over);
}

/** An active CPP member unless overridden. */
export function makeMember(over?: MemberOver): Promise<Member> {
  return insertMember("member", over);
}

/** A new website lead from a made-up clinic. */
export async function makeLead(over: Partial<LeadRow> = {}): Promise<LeadRow> {
  const u = uniq();
  const row: Record<string, unknown> = {
    type: "contact",
    segment: "other",
    first_name: "Pat",
    last_name: `Tester${u}`,
    email: `lead-${u}@example.test`,
    company: "Example Clinic",
    ...over,
  };
  for (const k of ["utm", "data"]) {
    if (row[k] !== undefined && row[k] !== null) row[k] = sql().json(row[k] as never);
  }
  delete row.id;
  delete row.partner_name;
  delete row.partner_clinic;
  const [lead] = await sql()<LeadRow[]>`insert into leads ${sql()(row)} returning *`;
  return lead;
}

/** An active rapid-kit price list item unless overridden. */
export async function makePriceItem(over: Partial<PriceRow> = {}): Promise<PriceRow> {
  const u = uniq();
  const row: Record<string, unknown> = {
    category: "rapid-kits",
    name: `Test cup ${u}`,
    sku: `T-${u}`,
    description: null,
    unit: "test",
    under100_cents: 699,
    over100_cents: 599,
    sort: 100,
    active: true,
    ...over,
  };
  delete row.id;
  const [p] = await sql()<PriceRow[]>`insert into quote_price_items ${sql()(row)} returning *`;
  return p;
}

/**
 * A draft labb-card clinic quote for a new lead (or `over.lead_id`), with the given lines.
 * A line without `price_item_id` gets a new price item unless it passes `price_item_id: null`.
 */
export async function makeQuote(
  over: Partial<SalesQuote> = {},
  items: Partial<QuoteItem>[] = [{}],
): Promise<{ q: SalesQuote; items: QuoteItem[]; lead: LeadRow }> {
  const lead = over.lead_id
    ? (await sql()<LeadRow[]>`select * from leads where id = ${over.lead_id}`)[0]
    : await makeLead();
  if (!lead) throw new Error(`makeQuote: no lead ${over.lead_id}`);
  const row: Record<string, unknown> = {
    kind: "clinic",
    title: "Test quote",
    html: "<p>Test quote</p>",
    price_level: "under100",
    payment_mode: "labb-card",
    token: randomBytes(16).toString("hex"),
    ...over,
    lead_id: lead.id,
  };
  if (row.billing !== undefined && row.billing !== null) row.billing = sql().json(row.billing as never);
  delete row.id;
  const [q] = await sql()<SalesQuote[]>`insert into sales_quotes ${sql()(row)} returning *`;
  const out: QuoteItem[] = [];
  for (const [i, it] of items.entries()) {
    const priceItemId = it.price_item_id === undefined ? (await makePriceItem()).id : it.price_item_id;
    const category = it.category ?? "rapid-kits";
    const line: Record<string, unknown> = {
      name: `Test line ${i + 1}`,
      sku: null,
      category,
      unit: "test",
      unit_cents: 699,
      qty: 25,
      min_qty: 0,
      adjustable: true,
      billing: billingFor(category),
      sort: (i + 1) * 10,
      ...it,
      price_item_id: priceItemId,
      quote_id: q.id,
    };
    delete line.id;
    const [r] = await sql()<QuoteItem[]>`insert into sales_quote_items ${sql()(line)} returning *`;
    out.push(r);
  }
  return { q, items: out, lead };
}

/** Throws unless the live connection is to the local test database (checked by the server, not the URL). */
export async function assertConnectedToTestDb(db: ReturnType<typeof sql> = sql()): Promise<void> {
  const [row] = await db<{ db: string }[]>`select current_database() as db`;
  if (row?.db !== TEST_DB_NAME) {
    throw new Error(`Refusing to touch database "${row?.db}": tests may only use ${TEST_DB_NAME}`);
  }
}

/**
 * Empties every app table (keeps schema_migrations) and restarts identity sequences.
 * Takes no arguments so `beforeEach(resetDb)` stays safe (vitest passes a context object to hooks).
 */
export function resetDb(): Promise<void> {
  return resetDbUsing(sql());
}

/** resetDb against an explicit connection; refuses before any TRUNCATE unless it is the test DB. */
export async function resetDbUsing(db: ReturnType<typeof sql>): Promise<void> {
  await assertConnectedToTestDb(db);
  const rows = await db<{ tablename: string }[]>`
    select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations'`;
  if (!rows.length) return;
  const list = rows.map((r) => `"${r.tablename}"`).join(", ");
  await db.unsafe(`truncate table ${list} restart identity cascade`);
}
