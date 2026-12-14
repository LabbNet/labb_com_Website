import { currentAccount, sameOrigin } from "@/lib/auth";
import { sql } from "@/lib/db";
import { logLeadEvent } from "@/lib/leads";
import { isStatus, statusLabel } from "@/lib/segments";
import { BOARD_LANES } from "@/lib/leadBoard";

// CPP swim lanes: a member (or their sales rep) moves one of their own leads to another lane. Logged in the lead's history.
export async function POST(req: Request) {
  const m = await currentAccount();
  if (!m) return Response.json({ error: "Sign in again." }, { status: 401 });
  if (!(await sameOrigin())) return Response.json({ error: "Reload the page and try again." }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { id?: unknown; status?: unknown };
  const id = String(body.id ?? "");
  const status = String(body.status ?? "");
  if (!/^\d+$/.test(id) || !isStatus(status) || !BOARD_LANES.includes(status)) return Response.json({ error: "That lane isn't available." }, { status: 400 });
  const db = sql();
  const [lead] = await db<{ status: string }[]>`
    select status from leads where id = ${id} and partner_id = ${m.id} and owner = 'partner' and not archived`;
  if (!lead) return Response.json({ error: "That lead wasn't found." }, { status: 404 });
  if (lead.status !== status) {
    const who = m.rep ? `${m.rep.name} (${m.clinic || m.name})` : m.clinic ? `${m.name} (${m.clinic})` : m.name;
    await db`update leads set status = ${status}, existing_client = false, updated_at = now() where id = ${id}`;
    await logLeadEvent(id, "status", `${statusLabel(lead.status)} to ${statusLabel(status)} (swim lanes)`, { id: m.rep?.id ?? m.id, name: who });
  }
  return Response.json({ ok: true });
}
