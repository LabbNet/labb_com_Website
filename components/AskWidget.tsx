"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

// Floating "Ask Labb" button, bottom right on public pages. Opens a small panel that posts to /api/ask
// (the same flow as the Ask Labb page: instant answer when Labb's content covers it, otherwise reviewed).
const HIDE = ["/admin", "/members", "/reads", "/learn", "/ask", "/meet", "/schedule", "/login", "/admin-login", "/forgot-password", "/reset-password", "/contract", "/account"];

// Clinic pages that show the new clinic offer (LppBanner) in place of Ask Labb: no floating button there either.
const OFFER_PAGES = ["/collection-sites", "/testing-professionals", "/welcome", "/find-your-platform", "/certifications"];

export function AskWidget() {
  const path = usePathname() || "/";
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector("textarea")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (HIDE.some((p) => path === p || path.startsWith(`${p}/`)) || OFFER_PAGES.includes(path)) return null;

  return (
    <div className={`askw${open ? " open" : ""}`}>
      {open && (
        <div className="askw-panel" ref={panel} role="dialog" aria-modal="false" aria-labelledby="askw-title">
          <div className="askw-head">
            <img src="/img/ask-labb-icon.svg" alt="" width={40} height={40} className="askw-head-ico" />
            <div style={{ flex: 1 }}>
              <strong id="askw-title">Ask Labb</strong>
              <span>Drug testing questions, answered from the Labb guidebooks</span>
            </div>
            <button type="button" className="askw-x" onClick={() => setOpen(false)} aria-label="Close">×</button>
          </div>
          <form action="/api/ask" method="post" onSubmit={() => setBusy(true)}>
            <div aria-hidden="true" style={{ position: "absolute", left: "-9999px" }}><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
            <label htmlFor="askw-q" className="sr-only">Your question</label>
            <textarea id="askw-q" name="question" required minLength={8} maxLength={1000} rows={4} placeholder="Ask about kits, drug panels, cutoffs, policies, collection or background checks" />
            <label htmlFor="askw-e" className="sr-only">Email</label>
            <input id="askw-e" name="email" type="email" required maxLength={200} autoComplete="email" placeholder="Your email (we'll send you the answer)" />
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Finding your answer..." : "Ask"}</button>
            <p className="askw-fine">Most answers appear right away. <a href="/ask">See answered questions</a></p>
          </form>
        </div>
      )}
      <button ref={button} type="button" className="askw-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={open ? "Close Ask Labb" : "Ask Labb"}>
        {open ? (
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
        ) : (
          <>
            <span className="askw-ico"><img src="/img/ask-labb-icon.svg" alt="" width={34} height={34} /></span>
            <span>Ask Labb</span>
          </>
        )}
      </button>
    </div>
  );
}
