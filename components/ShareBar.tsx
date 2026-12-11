"use client";
import { useEffect, useState } from "react";

// Share this page: LinkedIn, Facebook, X, email, copy link, and the phone's own share sheet where it has one.
// `url` is the page's clean public address (no tracking or lead tokens), so a shared link never carries the
// sharer's identity. Icon buttons; each has an accessible name and a hover tooltip.
const ICONS: Record<string, React.ReactNode> = {
  LinkedIn: <path fill="currentColor" d="M20.45 20.45h-3.55v-5.57c0-1.33-.03-3.04-1.85-3.04-1.86 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.12 2.06 2.06 0 0 1 0 4.12zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0z" />,
  Facebook: <path fill="currentColor" d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.96.93-1.96 1.89v2.25h3.33l-.53 3.49h-2.8V24C19.61 23.1 24 18.1 24 12.07z" />,
  X: <path fill="currentColor" d="M18.9 1.15h3.68l-8.04 9.19L24 22.85h-7.4l-5.8-7.58-6.63 7.58H.49l8.6-9.83L0 1.15h7.59l5.24 6.93 6.07-6.93zm-1.29 19.5h2.04L6.48 3.24H4.3l13.31 17.41z" />,
  Email: <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M3 5h18v14H3zM3 6l9 7 9-7" />,
  Copy: <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M10 14a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5M14 10a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" />,
  Copied: <path fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" d="M4 12.5l5 5L20 6.5" />,
  Share: <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M12 3v12M7 8l5-5 5 5M5 13v7h14v-7" />,
};
const Svg = ({ name }: { name: string }) => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">{ICONS[name]}</svg>
);

export function ShareBar({ url, title, className }: { url: string; title: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const [native, setNative] = useState(false);
  useEffect(() => setNative(typeof navigator !== "undefined" && typeof navigator.share === "function"), []);

  const u = encodeURIComponent(url);
  const t = encodeURIComponent(title);
  const links = [
    { name: "LinkedIn", label: "Share on LinkedIn", href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}` },
    { name: "Facebook", label: "Share on Facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${u}` },
    { name: "X", label: "Share on X", href: `https://twitter.com/intent/tweet?url=${u}&text=${t}` },
    { name: "Email", label: "Share by email", href: `mailto:?subject=${t}&body=${encodeURIComponent(`${title}\n\n${url}`)}` },
  ];

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link:", url);
    }
  }

  return (
    <div className={`share-bar${className ? ` ${className}` : ""}`} role="group" aria-label="Share this page">
      <span className="share-label">Share</span>
      {native && (
        <button type="button" className="share-btn" aria-label="Share" title="Share" onClick={() => navigator.share({ title, url }).catch(() => {})}>
          <Svg name="Share" />
        </button>
      )}
      {links.map((l) => (
        <a key={l.name} className={`share-btn share-${l.name.toLowerCase()}`} href={l.href} aria-label={l.label} title={l.label}
          target={l.name === "Email" ? undefined : "_blank"} rel="noopener noreferrer">
          <Svg name={l.name} />
        </a>
      ))}
      <button type="button" className={`share-btn${copied ? " is-copied" : ""}`} aria-label={copied ? "Link copied" : "Copy link"} title={copied ? "Link copied" : "Copy link"} onClick={copy}>
        <Svg name={copied ? "Copied" : "Copy"} />
      </button>
      <span className="sr-only" aria-live="polite">{copied ? "Link copied" : ""}</span>
    </div>
  );
}
