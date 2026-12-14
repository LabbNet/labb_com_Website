import { currentMember, sameOrigin } from "@/lib/auth";
import { sql } from "@/lib/db";
import { logLeadEvent } from "@/lib/leads";
import { isStatus, statusLabel } from "@/lib/segments";
import { BOARD_LANES } from "@/lib/leadBoard";

// Swim lanes: moving a card to another lane sets the lead's status, logged in the lead's history.
export async function POST(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return Response.json({ error: "Sign in again." }, { status: 401 });
  if (!(await sameOrigin())) return Response.json({ error: "Reload the page and try again." }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { id?: unknown; status?: unknown };
  const id = String(body.id ?? "");
  const status = String(body.status ?? "");
  if (!/^\d+$/.test(id) || !isStatus(status) || !BOARD_LANES.includes(status)) return Response.json({ error: "That lane isn't available." }, { status: 400 });
  const db = sql();
  const [lead] = await db<{ status: string }[]>`select status from leads where id = ${id} and owner = 'labb' and not archived`;
  if (!lead) return Response.json({ error: "That lead wasn't found." }, { status: 404 });
  if (lead.status !== status) {
    await db`update leads set status = ${status}, updated_at = now() where id = ${id}`;
    await logLeadEvent(id, "status", `${statusLabel(lead.status)} to ${statusLabel(status)} (swim lanes)`, { id: admin.id, name: admin.name });
  }
  return Response.json({ ok: true });
}
