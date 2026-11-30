import "server-only";
import { sql } from "@/lib/db";
import { getSetting } from "@/lib/leads";

export const BUDGET_CATEGORIES = [["staff", "Staff"], ["marketing", "Marketing"], ["software", "Software"], ["services", "Services and vendors"], ["events", "Events and trade shows"], ["other", "Other"]] as const;
export type BudgetItem = { id: number; label: string; category: string; amount_cents: number; period: "month" | "year"; share_pct: number; per_member: boolean; note: string | null; active: boolean };
export const PUBLISH_KEY = "cpp_budget_published";
export const FEE_KEY = "cpp_member_fee_cents";

// Members paying the CPP fee: active CPP members with active accounts.
export async function payingMembers() {
  const [r] = await sql()<{ n: number }[]>`select count(*)::int as n from members where role = 'member' and status = 'active' and cpp_status = 'active'`;
  return r?.n ?? 0;
}

// The CPP cost of one item per month: amount (monthly, or annual / 12), times members when it's per member, times the CPP share.
export const monthlyCpp = (i: Pick<BudgetItem, "amount_cents" | "period" | "share_pct" | "per_member">, members: number) =>
  Math.round((Number(i.amount_cents) / (i.period === "year" ? 12 : 1)) * (i.per_member ? members : 1) * (Number(i.share_pct) / 100));

export async function budget() {
  const [items, members, feeRaw, pub] = await Promise.all([
    sql()<BudgetItem[]>`select id, label, category, amount_cents::float8 as amount_cents, period, share_pct::float8 as share_pct, per_member, note, active from cpp_budget_items order by active desc, array_position(array['staff', 'marketing', 'software', 'services', 'events', 'other'], category), label`,
    payingMembers(), getSetting(FEE_KEY), getSetting(PUBLISH_KEY),
  ]);
  const fee = Math.max(0, Number(feeRaw ?? 6000) || 0);
  const spend = items.filter((i) => i.active).reduce((a, i) => a + monthlyCpp(i, members), 0);
  const income = fee * members;
  return { items, members, fee, spend, income, net: spend - income, perMember: members ? Math.round(spend / members) : 0, published: pub === "on" };
}
