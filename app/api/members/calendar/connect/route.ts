import { NextResponse } from "next/server";
import { currentAccount } from "@/lib/auth";
import { setFlash } from "@/lib/admin";
import { go } from "@/lib/http";
import { authUrl, isProvider, makeState, providerLabel, providerOn } from "@/lib/calendarConnect";

// "Connect Google Calendar" / "Connect Outlook" on My calendar: sends the member to sign in with
// Google or Microsoft. They come back to /api/members/calendar/callback.
export async function GET(req: Request) {
  const m = await currentAccount();
  if (!m) return go(req, "/login?next=/members/calendar");
  const provider = new URL(req.url).searchParams.get("provider") || "";
  if (!isProvider(provider)) return go(req, "/members/calendar");
  if (!providerOn(provider)) {
    await setFlash(`${providerLabel(provider)} connections aren't switched on yet. Labb is finishing the setup; use a calendar link for now.`, "error", undefined, "/members");
    return go(req, "/members/calendar");
  }
  return NextResponse.redirect(authUrl(provider, makeState(m.id, provider)), 303);
}
