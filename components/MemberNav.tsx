"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

// CPP member area tabs. The current page is highlighted (nested pages count toward their tab).
const TABS = [
  { href: "/members/home", label: "Home", d: "M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5" },
  { href: "/members", label: "Resources", exact: true, d: "M4 5a2 2 0 0 1 2-2h9l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM14 3v5h5M8 13h8M8 17h5" },
  { href: "/members/pricing", label: "Pricing", d: "M3 12V5a2 2 0 0 1 2-2h7l9 9-9 9-9-9zM8 8h.01" },
  { href: "/members/certifications", label: "Certifications", d: "M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM8.5 14 7 21l5-3 5 3-1.5-7" },
  { href: "/members/leads", label: "Leads", d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" },
  { href: "/members/calendar", label: "Calendar", d: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" },
  { href: "/members/quotes", label: "Quotes", d: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M9 13h6M9 17h6" },
  { href: "/members/videos", label: "Videos", d: "M15 10l5-3v10l-5-3M3 6h12v12H3z" },
  { href: "/members/trade-shows", label: "Trade shows", d: "M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6" },
  { href: "/members/billing", label: "Billing", d: "M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 10h20M6 15h4" },
  { href: "/members/reps", label: "Sales reps", d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M22 11h-6" },
];

// Shown only to members Labb has switched it on for (Admin > CPP member > Shelf-Life Tracker).
const SHELF_LIFE = { href: "/members/shelf-life", label: "Shelf-Life Tracker", d: "M8 2h8M9 2v6.5L4.5 17A2.5 2.5 0 0 0 6.7 21h10.6a2.5 2.5 0 0 0 2.2-4L15 8.5V2M7 14h10" };

export function MemberNav({ shelfLife = false }: { shelfLife?: boolean }) {
  const path = usePathname() || "";
  return (
    <nav aria-label="Member area" className="admin-nav member-tabs">
      {(shelfLife ? [...TABS, SHELF_LIFE] : TABS).map((t: (typeof TABS)[number]) => {
        const on = t.exact ? path === t.href : path === t.href || path.startsWith(`${t.href}/`);
        return (
          <Link key={t.href} href={t.href} aria-current={on ? "page" : undefined}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={t.d} /></svg>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
