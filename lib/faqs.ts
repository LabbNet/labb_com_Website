import { sql } from "@/lib/db";

// labb.com FAQ (/faq). Questions are grouped by section and edited in Admin > Content > FAQ.
// Answers are plain text; [link text](/path) makes a link.
export type FaqRow = { id: number; section: string; question: string; answer: string; sort: number; published: boolean; updated_at: string };

export const FAQ_SECTIONS: [string, string][] = [
  ["about", "About Labb"],
  ["platforms", "Software platforms"],
  ["kits", "Test kits and testing"],
  ["employers", "For employers"],
  ["training", "Training and certification"],
  ["quick-test", "Quick Test for individuals"],
  ["cpp", "Channel Partner Program"],
  ["ask", "Ask Labb and The Labb Report"],
];

export async function listFaqs(all = false) {
  try {
    const db = sql();
    return await db<FaqRow[]>`select * from site_faqs ${all ? db`` : db`where published`} order by sort, id`;
  } catch {
    return [] as FaqRow[];
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Answer text to HTML: escaped, with [text](/path or https://...) links and paragraph breaks.
export function faqHtml(a: string) {
  return esc(a)
    .replace(/\[([^\]]+)\]\(((?:\/|https:\/\/)[^)\s]*)\)/g, (_m, t, u) => `<a href="${u}"${u.startsWith("http") ? ' target="_blank" rel="noopener"' : ""}>${t}</a>`)
    .split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("");
}
// Plain text for search engines (FAQPage structured data).
export const faqText = (a: string) => a.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
