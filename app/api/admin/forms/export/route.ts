import { currentMember } from "@/lib/auth";
import { formLabel, formRecords } from "@/lib/formRecords";
import { segmentLabel, statusLabel } from "@/lib/segments";

export const dynamic = "force-dynamic";

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v);
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export async function GET(req: Request) {
  const admin = await currentMember();
  if (!admin || admin.role !== "admin") return new Response("Not authorized", { status: 403 });
  const { rows } = await formRecords(Object.fromEntries(new URL(req.url).searchParams), 100000);
  const head = ["ID", "Received", "Form", "First name", "Last name", "Organization", "Email", "Phone", "State", "Segment", "Status", "Archived", "Existing client", "Download", "Page", "Message"];
  const lines = rows.map((r) => [r.id, r.created_at, formLabel(r.type), r.first_name, r.last_name, r.company, r.email, r.phone, r.state,
    segmentLabel(r.segment), statusLabel(r.status), r.archived ? "Yes" : "No", r.existing_client ? "Yes" : "No", r.resource, r.page, r.message].map(cell).join(","));
  const csv = "﻿" + [head.map(cell).join(","), ...lines].join("\r\n");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="labb-form-submissions-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" } });
}
