import { currentAccount } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { go } from "@/lib/http";
import { syncHostCalendar } from "@/lib/calsync";
import { finishConnect, providerLabel, readState } from "@/lib/calendarConnect";

// Google or Microsoft sends the member back here after they sign in and allow calendar access.
export async function GET(req: Request) {
  const back = "/members/calendar";
  const flash = (msg: string, k: "ok" | "error" = "ok") => setFlash(msg, k, undefined, "/members");
  const m = await currentAccount();
  if (!m) return go(req, `/login?next=${back}`);
  const p = new URL(req.url).searchParams;
  const st = readState(p.get("state") || "");
  if (!st || st.memberId !== m.id) {
    await flash("That calendar sign-in expired or didn't match your login. Please try connecting again.", "error");
    return go(req, back);
  }
  const code = p.get("code");
  if (!code) {
    await flash(p.get("error") === "access_denied" ? "Calendar not connected: access wasn't allowed." : "Calendar not connected. Please try again.", "error");
    return go(req, back);
  }
  try {
    const { email } = await finishConnect(m.id, st.provider, code);
    const r = await syncHostCalendar(m.id);
    await flash(`${providerLabel(st.provider)} connected${email ? ` (${email})` : ""}.${r.ok ? ` ${r.count} busy ${r.count === 1 ? "time" : "times"} blocked.` : ""} Appointments you book now go on this calendar.`);
  } catch (e) {
    console.error("[calendar] connect failed", e instanceof Error ? e.message : e);
    await flash(`Calendar not connected: ${e instanceof Error ? e.message : "something went wrong"}`, "error");
  }
  return go(req, back);
}
