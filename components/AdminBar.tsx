import Link from "next/link";
import { currentMember } from "@/lib/auth";
import { sql } from "@/lib/db";

// Admin navigation: five sections. The current section's pages show as tabs underneath.
const SECTIONS = [
  { label: "Analytics", links: [{ href: "/admin/analytics", label: "Analytics" }] },
  {
    label: "Sales",
    links: [
      { href: "/admin/crm", label: "CRM" },
      { href: "/admin/leads", label: "Leads" },
      { href: "/admin/forms", label: "Form submissions" },
      { href: "/admin/leads/new", label: "Add a lead" },
      { href: "/admin/leads/duplicates", label: "Duplicates" },
      { href: "/admin/meetings", label: "Meetings" },
      { href: "/admin/surveys", label: "Feedback surveys" },
      { href: "/admin/calendar", label: "Calendar" },
      { href: "/admin/sales-quotes", label: "Quotes" },
      { href: "/admin/sales-quotes/contracts", label: "Contract library" },
      { href: "/admin/sales-quotes/prices", label: "Quote prices" },
      { href: "/admin/quotes", label: "CPP quotes" },
      { href: "/admin/signature", label: "My signature" },
    ],
  },
  {
    label: "Content",
    links: [
      { href: "/admin/ask", label: "Ask Labb" },
      { href: "/admin/faq", label: "FAQ" },
      { href: "/admin/articles", label: "Articles" },
      { href: "/admin/email", label: "Email" },
      { href: "/admin/email/analytics", label: "Email analytics" },
      { href: "/admin/sequences", label: "Sequences" },
      { href: "/admin/contacts", label: "Contacts" },
    ],
  },
  {
    label: "CPP",
    links: [
      { href: "/admin/members", label: "Members" },
      { href: "/admin/members/agreement", label: "Agreement" },
      { href: "/admin/cpp-videos", label: "Videos" },
      { href: "/admin/pricing", label: "Pricing" },
      { href: "/admin/trade-shows", label: "Trade shows" },
      { href: "/admin/shelf-life", label: "Shelf-life requests" },
      { href: "/admin/cpp-budget", label: "Budget" },
    ],
  },
  {
    label: "Learning",
    links: [
      { href: "/admin/courses", label: "Courses" },
      { href: "/admin/learners", label: "Learners" },
    ],
  },
  { label: "Settings", links: [{ href: "/admin/settings", label: "Settings" }, { href: "/admin/access", label: "Admin users" }, { href: "/admin/approvals", label: "Claude approvals" }] },
];

export async function AdminBar({ title, current }: { title: string; current: string }) {
  // The reads schedule link shows only for the superadmin and admins given read access; Access only for the superadmin.
  const m = await currentMember();
  const [x] = m ? await sql()<{ superadmin: boolean; reads: boolean }[]>`select superadmin, (read_role is not null or read_approver) as reads from members where id = ${m.id}` : [];
  const found = SECTIONS.find((s) => s.links.some((l) => l.href === current));
  // Admin users is the superadmin's page only.
  const section = found && { ...found, links: found.links.filter((l) => (l.href !== "/admin/access" && l.href !== "/admin/cpp-budget") || x?.superadmin) };
  return (
    <section className="member-bar admin-bar">
      <div className="wrap">
        <div className="ab-top">
          <div>
            <span className="eyebrow">Labb admin</span>
            <strong>{title}</strong>
          </div>
          <div className="ab-util">
            {(x?.superadmin || x?.reads) && <Link href="/reads">Reads schedule</Link>}
            <Link href="/members/home">Member area</Link>
            <form action="/api/auth/logout" method="post"><button type="submit" className="linkish">Sign out</button></form>
          </div>
        </div>
        <nav aria-label="Admin" className="admin-nav">
          {SECTIONS.map((s) => (
            <Link key={s.label} href={s.links[0].href} aria-current={s === section ? "true" : undefined}>{s.label}</Link>
          ))}
        </nav>
        {section && section.links.length > 1 && (
          <nav aria-label={`${section.label} pages`} className="admin-subnav">
            {section.links.map((l) => (
              <Link key={l.href} href={l.href} aria-current={current === l.href ? "page" : undefined}>{l.label}</Link>
            ))}
          </nav>
        )}
      </div>
    </section>
  );
}

export function Flash({ flash }: { flash: { msg: string; link?: string; kind: "ok" | "error" } | null }) {
  if (!flash) return null;
  return (
    <div className={flash.kind === "error" ? "form-error" : "form-ok"} role="status" style={{ marginBottom: 24 }}>
      {flash.msg}
      {flash.link && <input readOnly value={flash.link} className="copy-link" aria-label="Link to send" />}
    </div>
  );
}
