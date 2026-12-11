"use client";
import { useEffect, useState } from "react";

// Share this page: LinkedIn, Facebook, X, email, copy link, and the phone's own share sheet where it has one.
// `url` is the page's clean public address (no tracking or lead tokens), so a shared link never carries the
// sharer's identity.
export function ShareBar({ url, title, className }: { url: string; title: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const [native, setNative] = useState(false);
  useEffect(() => setNative(typeof navigator !== "undefined" && typeof navigator.share === "function"), []);

  const u = encodeURIComponent(url);
  const t = encodeURIComponent(title);
  const links = [
    { label: "LinkedIn", href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}` },
    { label: "Facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${u}` },
    { label: "X", href: `https://twitter.com/intent/tweet?url=${u}&text=${t}` },
    { label: "Email", href: `mailto:?subject=${t}&body=${encodeURIComponent(`${title}\n\n${url}`)}` },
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
    <div className={`share-bar${className ? ` ${className}` : ""}`} aria-label="Share this page">
      <span className="share-label">Share</span>
      {native && (
        <button type="button" className="share-btn" onClick={() => navigator.share({ title, url }).catch(() => {})}>
          Share…
        </button>
      )}
      {links.map((l) => (
        <a key={l.label} className="share-btn" href={l.href} target={l.label === "Email" ? undefined : "_blank"} rel="noopener noreferrer">
          {l.label}
        </a>
      ))}
      <button type="button" className="share-btn" onClick={copy}>{copied ? "Link copied" : "Copy link"}</button>
    </div>
  );
}
