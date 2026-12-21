// Email sequence rendering, shared by the server (real sends) and the editor (live preview), so the preview
// is exactly what goes out. No server-only imports here.
//
// Writing format for a step's body:
//   Blank line           starts a new paragraph. A single line break stays a line break (good for signatures).
//   - item               bulleted list (every line in the block starts with "- ")
//   1. item              numbered list
//   ^ text               small grey print (disclaimers)
//   **bold**             bold
//   [text](url)          link
//   [[button: Label | url]]   orange button
//   {{guidebook_button}} the reader's guidebook button ("Get the construction guidebook")
//   {{booking_button}}   "Pick a time to talk" button to the CPP member's booking page (Labb's when Labb sends)
//   Merge fields: {{first_name}} {{company_name}} {{industry_employers}} {{guidebook_name}} {{guidebook_url}} {{quote_url}}
//                 {{member_name}} {{clinic_name}} {{member_contact}} {{booking_url}} (the CPP member who started it, or Labb)

export type SeqVars = {
  first_name: string; company_name: string; industry_employers: string; guidebook_name: string; guidebook_url: string;
  guidebook_label: string; quote_url: string;
  member_name: string; clinic_name: string; member_contact: string; booking_url: string;
};

export const MERGE_HELP: [string, string][] = [
  ["{{first_name}}", "First name, or \"there\" when unknown"],
  ["{{company_name}}", "Company, or \"your company\""],
  ["{{industry_employers}}", "\"construction employers\", or \"employers\" when the employer type isn't known"],
  ["{{guidebook_name}}", "\"construction guidebook\", or \"Employers Guidebook\""],
  ["{{guidebook_button}}", "Button to the reader's guidebook (on its own line)"],
  ["{{guidebook_url}}", "Link to the reader's guidebook"],
  ["{{quote_url}}", "Link to request a quote"],
  ["{{member_name}}", "CPP member who started it (\"The Labb team\" when Labb sends)"],
  ["{{clinic_name}}", "The member's clinic (\"Labb\" when Labb sends)"],
  ["{{member_contact}}", "The member's phone, or their email if no phone"],
  ["{{booking_button}}", "Button to the member's booking page (on its own line)"],
  ["{{booking_url}}", "Link to the member's booking page"],
];
export const FORMAT_HELP: [string, string][] = [
  ["Blank line", "New paragraph"],
  ["- item", "Bulleted list"],
  ["1. item", "Numbered list"],
  ["^ text", "Small grey print"],
  ["**bold**", "Bold"],
  ["[text](https://...)", "Link"],
  ["[[button: Label | https://...]]", "Button"],
];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ORANGE = "#CF743C";

export function fill(text: string, v: SeqVars) {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k: string) => (k in v && k !== "guidebook_label" ? (v as Record<string, string>)[k] : m));
}

export function button(href: string, label: string) {
  return `<p style="margin:26px 0"><a href="${esc(href)}" style="background:${ORANGE};color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px;display:inline-block">${esc(label)}</a></p>`;
}

// Inline: escape, then bold and links. URLs may only be http(s) or mailto.
function inline(s: string) {
  let out = esc(s);
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^)\s]+)\)/g, (_m, t: string, u: string) => `<a href="${u}" style="color:${ORANGE}">${t}</a>`);
  // Bare email addresses become mailto links.
  out = out.replace(/(^|[\s(])([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})(?![^<]*<\/a>)/g, (_m, pre: string, e: string) => `${pre}<a href="mailto:${e}" style="color:${ORANGE}">${e}</a>`);
  return out;
}

export function renderBody(text: string, v: SeqVars) {
  const blocks = String(text || "").replace(/\r/g, "").split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  return blocks.map((b) => {
    if (/^\{\{\s*guidebook_button\s*\}\}$/.test(b)) return button(v.guidebook_url, v.guidebook_label);
    if (/^\{\{\s*booking_button\s*\}\}$/.test(b)) return button(v.booking_url, v.booking_url.startsWith("mailto:") ? "Email me to set up a time" : "Pick a time to talk");
    const btn = b.match(/^\[\[button:\s*([^|\]]+)\|\s*([^\]]+)\]\]$/);
    if (btn) return button(fill(btn[2].trim(), v), fill(btn[1].trim(), v));
    const lines = b.split("\n").map((l) => l.trim());
    if (lines.every((l) => /^- /.test(l))) return `<ul style="padding-left:20px;margin:0 0 16px">${lines.map((l) => `<li style="margin-bottom:6px">${inline(fill(l.slice(2), v))}</li>`).join("")}</ul>`;
    if (lines.every((l) => /^\d+[.)] /.test(l))) return `<ol style="padding-left:20px;margin:0 0 16px">${lines.map((l) => `<li style="margin-bottom:6px">${inline(fill(l.replace(/^\d+[.)] /, ""), v))}</li>`).join("")}</ol>`;
    if (lines.every((l) => /^\^ ?/.test(l))) return `<p style="color:#5f6a74;font-size:14px;line-height:21px">${lines.map((l) => inline(fill(l.replace(/^\^ ?/, ""), v))).join("<br>")}</p>`;
    return `<p style="margin:0 0 16px">${lines.map((l) => inline(fill(l, v))).join("<br>")}</p>`;
  }).join("\n");
}

// The full email: header with the logo, the body, and the footer (company address and unsubscribe).
export function emailShell(o: { subject: string; preheader?: string | null; body: string; footer: string; logo: string }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(o.subject)}</title></head><body style="margin:0;padding:0">${o.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(o.preheader)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;overflow:hidden">
<tr><td style="background:#404951;padding:18px 28px;border-bottom:4px solid ${ORANGE}"><img src="${o.logo}" alt="Labb" width="96" style="display:block;border:0;height:auto"></td></tr>
<tr><td style="padding:28px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#404951">${o.body}</td></tr>
</table>${o.footer}</td></tr></table></body></html>`;
}

// Industry routing for the guidebook button and wording. Unknown employer type: the general Employers Guidebook.
export function guideRoute(industry: string | null | undefined) {
  const i = String(industry || "").toLowerCase();
  if (/construct/.test(i)) return { slug: "construction-screening-guidebook", label: "construction" };
  if (/manufactur/.test(i)) return { slug: "manufacturing-screening-guidebook", label: "manufacturing" };
  if (/logistic|warehous|supply|freight|transport|trucking|distribution|deliver|dsp|afp/.test(i)) return { slug: "logistics-screening-guidebook", label: "logistics and warehousing" };
  if (/health|medical|hospital|nursing/.test(i)) return { slug: "healthcare-screening-guidebook", label: "healthcare" };
  if (/hospitality|hotel|restaurant|food service/.test(i)) return { slug: "hospitality-screening-guidebook", label: "hospitality" };
  return { slug: "employers-guidebook", label: null as string | null };
}

export type SeqMember = { name: string; email: string; clinic: string | null; phone: string | null; booking_slug: string | null };
export function varsFor(o: { name?: string | null; company?: string | null; industry?: string | null; siteUrl: string; utm?: string; member?: SeqMember | null }) {
  const r = guideRoute(o.industry);
  const q = o.utm ? `?${o.utm}` : "";
  const first = String(o.name || "").trim().split(/\s+/)[0];
  return {
    first_name: first || "there",
    company_name: o.company?.trim() || "your company",
    industry_employers: r.label ? `${r.label} employers` : "employers",
    guidebook_name: r.label ? `${r.label} guidebook` : "Employers Guidebook",
    guidebook_url: `${o.siteUrl}/resources/${r.slug}${q}`,
    guidebook_label: r.label ? `Get the ${r.label} guidebook` : "Get the Employers Guidebook",
    quote_url: `${o.siteUrl}/get-a-quote${q}`,
    member_name: o.member?.name || "The Labb team",
    clinic_name: o.member?.clinic || o.member?.name || "Labb",
    member_contact: o.member ? o.member.phone || o.member.email : "(877) 868-9967",
    booking_url: o.member ? (o.member.booking_slug ? `${o.siteUrl}/schedule/${o.member.booking_slug}` : `mailto:${o.member.email}`) : `${o.siteUrl}/schedule`,
  } satisfies SeqVars;
}
