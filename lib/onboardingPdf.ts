import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { getSetting, leadName, type LeadRow } from "@/lib/leads";
import { emailLayout, esc, sendMail } from "@/lib/mail";
import { segmentLabel } from "@/lib/segments";
import { absoluteUrl } from "@/lib/site";
import {
  addressLines, BILLING_LABEL, drugsFor, getQuoteByToken, KIT_BOX, lineCents, money, packOf, PAYMENT_MODES, QUOTE_SECTIONS, quoteNumber, sectionOf, shipRate, termInfo, totals,
  type QuoteItem, type SalesQuote,
} from "@/lib/salesQuotes";

// Client onboarding and shipping sheet: one PDF per signed quote for Labb's onboarding team.
const DARK = rgb(64 / 255, 73 / 255, 81 / 255);
const ORANGE = rgb(207 / 255, 116 / 255, 60 / 255);
const MUTED = rgb(0.42, 0.45, 0.49);
const LINE = rgb(0.84, 0.86, 0.88);
const W = 612, H = 792, M = 48;

// Standard PDF fonts only cover Latin-1: swap smart punctuation and drop anything else.
const clean = (s: unknown) => String(s ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/•/g, "*").replace(/[^\x20-\x7E\xA0-\xFF]/g, "").trim();
const fmt = (d: Date | string | null | undefined, time = false) => d
  ? new Date(d).toLocaleString("en-US", { month: "long", day: "numeric", year: "numeric", ...(time ? { hour: "numeric", minute: "2-digit" } : {}), timeZone: "America/New_York" }) + (time ? " ET" : "")
  : "";

class Sheet {
  page!: PDFPage; y = 0;
  constructor(public doc: PDFDocument, public reg: PDFFont, public bold: PDFFont, public title: string) {}
  newPage() { this.page = this.doc.addPage([W, H]); this.y = H - M; this.page.drawText(clean(this.title), { x: M, y: 24, size: 7.5, font: this.reg, color: MUTED }); }
  need(h: number) { if (this.y - h < 50) this.newPage(); }
  wrap(text: string, font: PDFFont, size: number, width: number) {
    const out: string[] = [];
    for (const para of String(text ?? "").split(/\n/).map(clean)) {
      let line = "";
      for (const w of para.split(/\s+/)) {
        const t = line ? `${line} ${w}` : w;
        if (font.widthOfTextAtSize(t, size) > width && line) { out.push(line); line = w; } else line = t;
      }
      out.push(line);
    }
    return out;
  }
  text(s: string, o: { x?: number; size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; width?: number; gap?: number } = {}) {
    const size = o.size ?? 9.5, font = o.font ?? this.reg, x = o.x ?? M;
    for (const l of this.wrap(s, font, size, o.width ?? W - M - x)) { this.need(size + 4); this.page.drawText(l, { x, y: this.y - size, size, font, color: o.color ?? DARK }); this.y -= size + (o.gap ?? 4); }
  }
  heading(s: string) {
    this.need(90); this.y -= 10;
    this.page.drawText(clean(s).toUpperCase(), { x: M, y: this.y - 10, size: 9, font: this.bold, color: ORANGE });
    this.y -= 15; this.page.drawLine({ start: { x: M, y: this.y }, end: { x: W - M, y: this.y }, thickness: 0.75, color: LINE }); this.y -= 8;
  }
  // Label and value pairs in two columns.
  pairs(rows: [string, string | null | undefined][]) {
    const list = rows.filter(([, v]) => v && v.trim());
    const colW = (W - 2 * M - 20) / 2;
    for (let i = 0; i < list.length; i += 2) {
      const pair = list.slice(i, i + 2);
      const heights = pair.map(([, v]) => this.wrap(v!, this.reg, 9.5, colW).length);
      const h = 12 + Math.max(...heights) * 13.5 + 6;
      this.need(h);
      const top = this.y;
      pair.forEach(([k, v], j) => {
        const x = M + j * (colW + 20);
        this.page.drawText(clean(k), { x, y: top - 8, size: 7.5, font: this.bold, color: MUTED });
        this.wrap(v!, this.reg, 9.5, colW).forEach((l, n) => this.page.drawText(l, { x, y: top - 22 - n * 13.5, size: 9.5, font: this.reg, color: DARK }));
      });
      this.y = top - h;
    }
  }
}

export async function onboardingPdf(q: SalesQuote, allItems: QuoteItem[], lead: LeadRow, rep: { name: string; email: string; phone: string | null; clinic?: string | null } | null) {
  const doc = await PDFDocument.create();
  doc.setTitle(`Client onboarding and shipping, ${quoteNumber(q)}`); doc.setAuthor("Ramsey Diagnostics Corporation d/b/a Labb");
  const reg = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const company = lead.company || leadName(lead);
  const s = new Sheet(doc, reg, bold, `Labb client onboarding and shipping  |  ${quoteNumber(q)}  |  ${company}  |  Confidential, for Labb internal use`);
  s.newPage();

  // Header band
  s.page.drawRectangle({ x: 0, y: H - 96, width: W, height: 96, color: DARK });
  s.page.drawRectangle({ x: 0, y: H - 100, width: W, height: 4, color: ORANGE });
  try {
    const png = await doc.embedPng(await readFile(path.join(process.cwd(), "public/brand/labb-logo-white.png")));
    const h = 34, w = (png.width / png.height) * h;
    s.page.drawImage(png, { x: M, y: H - 66, width: w, height: h });
  } catch { s.page.drawText("Labb", { x: M, y: H - 60, size: 26, font: bold, color: rgb(1, 1, 1) }); }
  const right = (t: string, y: number, size: number, f: PDFFont) => s.page.drawText(clean(t), { x: W - M - f.widthOfTextAtSize(clean(t), size), y, size, font: f, color: rgb(1, 1, 1) });
  right("Client Onboarding and Shipping", H - 46, 15, bold);
  right(`${quoteNumber(q)}  |  Completed ${fmt(q.signed_at)}`, H - 64, 9, reg);
  s.y = H - 120;

  const items = allItems.filter((i) => !i.excluded);
  const t = totals(items, q.saas_term, shipRate(q));
  const mode = PAYMENT_MODES.find((m) => m.value === q.payment_mode)?.label || q.payment_mode;

  s.heading("Client");
  s.pairs([
    ["Organization", company],
    ["Client type", segmentLabel(lead.segment)],
    ["Primary contact", leadName(lead)],
    ["Contact email", lead.email],
    ["Contact phone", lead.phone],
    ["Location", [lead.city, lead.state].filter(Boolean).join(", ")],
    ["Signed by", `${q.signed_name || ""}${q.signed_title ? `, ${q.signed_title}` : ""}`],
    ["Contract completed", fmt(q.signed_at, true)],
  ]);

  s.heading("Billing and shipping");
  const b = q.billing;
  if (b) {
    s.pairs([
      ["Billing email", b.email], ["Billing phone", b.phone],
      ["Bill to", addressLines(b.bill).join("\n")],
      ["Ship to", (b.ship ? addressLines(b.ship) : [company, ...addressLines(b.bill)]).join("\n") + (b.ship ? "" : "\n(same as billing)")],
    ]);
  } else s.text("No billing or shipping record on file. This quote was signed before billing details were required. Confirm the ship-to address with the client before shipping.", { color: ORANGE });

  s.heading("Products and services ordered");
  const ordered = items.filter((i) => i.billing !== "invoiced" && i.qty > 0);
  const cols = [M, M + 280, M + 350, M + 430];
  let heads = ["Item", "Qty", "Billing", "Amount"];
  const headRow = () => {
    s.need(20);
    heads.forEach((h, n) => s.page.drawText(h.toUpperCase(), { x: n === 3 ? W - M - bold.widthOfTextAtSize(h.toUpperCase(), 7.5) : cols[n], y: s.y - 8, size: 7.5, font: bold, color: MUTED }));
    s.y -= 16;
  };
  headRow();
  const row = (name: string, sub: string, qty: string, bill: string, amt: string) => {
    const lines = s.wrap(name, bold, 9, 270), subs = sub ? s.wrap(sub, reg, 7.5, 270) : [];
    const h = lines.length * 12 + subs.length * 10 + 8;
    if (s.y - h < 50) { s.newPage(); headRow(); }
    const top = s.y;
    lines.forEach((l, n) => s.page.drawText(l, { x: cols[0], y: top - 9 - n * 12, size: 9, font: bold, color: DARK }));
    subs.forEach((l, n) => s.page.drawText(l, { x: cols[0], y: top - 9 - lines.length * 12 - n * 10, size: 7.5, font: reg, color: MUTED }));
    s.page.drawText(clean(qty), { x: cols[1], y: top - 9, size: 9, font: reg, color: DARK });
    s.page.drawText(clean(bill), { x: cols[2], y: top - 9, size: 9, font: reg, color: DARK });
    s.page.drawText(clean(amt), { x: W - M - reg.widthOfTextAtSize(clean(amt), 9), y: top - 9, size: 9, font: reg, color: DARK });
    s.y = top - h;
    s.page.drawLine({ start: { x: M, y: s.y + 3 }, end: { x: W - M, y: s.y + 3 }, thickness: 0.4, color: LINE });
  };
  if (!ordered.length) s.text("No products on this order.", { color: MUTED });
  for (const i of ordered) {
    const box = packOf(i) > 1;
    const qty = box ? `${i.qty} ${i.qty === 1 ? "box" : "boxes"}` : String(i.qty);
    const sub = [i.sku, box ? `${i.qty * KIT_BOX} tests (${KIT_BOX} per box)` : ""].filter(Boolean).join("  |  ");
    const amt = i.unit_cents ? `${money(lineCents(i))}${i.billing === "monthly" ? "/mo" : ""}` : "Included";
    row(i.name, sub, qty, BILLING_LABEL[i.billing] || i.billing, amt);
  }
  if (t.shipping) row("Shipping", `${t.boxes} ${t.boxes === 1 ? "box" : "boxes"} of test kits at ${money(shipRate(q))} per box`, `${t.boxes} ${t.boxes === 1 ? "box" : "boxes"}`, "One time", money(t.shipping));

  // Every product and service on the quote with the client's price, ordered or not, so any of them can be set up
  // in Labb Station at this client's price when they need it. Lines the rep took off the quote are listed too.
  s.heading("Client price list: every product and service quoted");
  s.text("Set these prices up for this client in Labb Station, including items they didn't order today.", { size: 8.5, color: MUTED });
  s.y -= 4;
  heads = ["Item", "Status", "Billing", "Client price"];
  headRow();
  // Short enough for the price column; a kit's per-test price goes on the line under its name.
  const unitPrice = (i: QuoteItem) => {
    if (packOf(i) > 1 && i.unit_cents) return `${money(i.unit_cents * KIT_BOX)}/box`;
    if (!i.unit_cents) return i.billing === "invoiced" ? "Ask Labb sales" : "Included";
    return i.billing === "monthly" ? `${money(i.unit_cents)}/mo` : money(i.unit_cents);
  };
  const unitNote = (i: QuoteItem) => (packOf(i) > 1 && i.unit_cents ? `${money(i.unit_cents)} per test, ${KIT_BOX} per box` : i.unit && i.unit_cents && !/^(per )?each$/i.test(i.unit.trim()) ? `Price ${i.unit.toLowerCase().startsWith("per") ? i.unit : `per ${i.unit}`}` : "");
  const status = (i: QuoteItem) => (i.excluded ? "Not on quote" : i.billing === "invoiced" ? "Billed as used" : i.qty > 0 ? "Ordered" : "Not ordered");
  for (const sec of QUOTE_SECTIONS) {
    const list = allItems.filter((i) => sectionOf(i) === sec.key);
    if (!list.length) continue;
    s.need(40);
    s.page.drawText(clean(sec.title), { x: M, y: s.y - 10, size: 8.5, font: bold, color: ORANGE });
    s.y -= 18;
    for (const i of list) {
      const drugs = drugsFor(i);
      row(i.name, [i.sku, unitNote(i), drugs].filter(Boolean).join("  |  "), status(i), BILLING_LABEL[i.billing] || i.billing, unitPrice(i));
    }
  }
  if (!allItems.length) s.text("No products on this quote.", { color: MUTED });

  s.heading("Payment");
  s.pairs([
    ["Payment method", mode],
    ...paymentRows(q, t),
    ["Software billing", t.monthly ? `${termInfo(q.saas_term).value}, ${money(t.saas)} per ${termInfo(q.saas_term).period}` : "No software on this order"],
  ]);

  s.heading("Account team");
  s.pairs([
    [q.member_id ? "CPP member" : "Labb rep", rep ? `${rep.clinic && q.member_id ? `${rep.clinic}: ` : ""}${rep.name}` : "Labb sales"],
    ["Rep contact", rep ? [rep.email, rep.phone].filter(Boolean).join("  |  ") : "info@labb.com"],
    ["Quote", `${quoteNumber(q)}: ${q.title}`],
    ["Quote record", absoluteUrl(`/admin/sales-quotes/${q.id}`)],
  ]);

  s.heading("Onboarding checklist");
  for (const c of [
    "Contact the client to schedule onboarding",
    "Confirm the ship-to address and delivery contact",
    "Ship the products listed above",
    "Create the client's accounts and locations",
    "Set up laboratory and MRO services, if listed",
    "Complete onboarding and training",
  ]) {
    s.need(16);
    s.page.drawRectangle({ x: M, y: s.y - 10, width: 9, height: 9, borderColor: DARK, borderWidth: 0.8 });
    s.page.drawText(c, { x: M + 16, y: s.y - 9, size: 9.5, font: reg, color: DARK });
    s.y -= 16;
  }
  return doc.save();
}

/**
 * The sheet's payment rows. Lead-to-client quotes are never charged at signing, so they never read as
 * due or awaiting payment; their status follows the account setup instead.
 */
export function paymentRows(q: SalesQuote, t: ReturnType<typeof totals>): [string, string][] {
  if (q.flow === "lead-to-client") {
    // A date column is UTC midnight: format it in UTC so it isn't shown as the day before in ET.
    const start = q.start_date ? new Date(q.start_date).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : "the start date";
    const status: Record<string, string> = {
      signed: "Signed. The client is saving a card; nothing is charged until the start date.",
      scheduled: `Card saved for autopay. Account setup and billing start ${start}.`,
      started: `Account set up. Billed by autopay from ${start}.`,
      handover_failed: "Account setup failed. See the quote in admin.",
    };
    return [
      ["Charged at signing", "Nothing was charged at signing. The card is saved for autopay."],
      ["Payment status", status[q.status] ?? "See the quote in admin."],
    ];
  }
  const paid = q.paid_at || q.status === "paid";
  return [
    ["Due at acceptance", money(t.dueToday)],
    ["Payment status", !t.dueToday ? "Nothing due at acceptance" : paid ? `Paid ${money(q.paid_cents || 0)} on ${fmt(q.paid_at)}` : q.payment_mode === "labb-card" ? "Awaiting card payment" : q.payment_mode === "partner" ? "Billed by the CPP member" : "Labb to invoice"],
  ];
}

export async function onboardingEmails() {
  const raw = (await getSetting("onboarding_emails")) || process.env.ONBOARDING_EMAIL || "info@labb.com";
  return [...new Set(raw.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
}

export const onboardingFilename = (q: SalesQuote, company: string) =>
  `Labb-onboarding-${quoteNumber(q)}-${company.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "client"}.pdf`;

// Emails the onboarding sheet to the onboarding team. Called once, right after the client signs.
export async function sendOnboarding(token: string) {
  const data = await getQuoteByToken(token);
  if (!data || !data.q.signed_at) return;
  const { q, items, lead, rep } = data;
  const pdf = await onboardingPdf(q, items, lead, rep);
  const company = lead.company || leadName(lead);
  const ship = q.billing ? addressLines(q.billing.ship || q.billing.bill).join(", ") : "No address on file";
  await sendMail(await onboardingEmails(), `New client to onboard: ${company} (${quoteNumber(q)})`,
    emailLayout("New client ready for onboarding", `<p><strong>${esc(company)}</strong> signed quote ${quoteNumber(q)} (${esc(q.title)}) on ${esc(fmt(q.signed_at, true))}.</p><p>Contact: ${esc(leadName(lead))}, ${esc(lead.email)}${lead.phone ? `, ${esc(lead.phone)}` : ""}<br>Ship to: ${esc(ship)}</p><p>The onboarding and shipping sheet is attached. Schedule onboarding with the client and ship the order.</p>`,
      { href: absoluteUrl(`/admin/sales-quotes/${q.id}`), label: "Open the quote" }),
    `${company} signed quote ${quoteNumber(q)}. The onboarding and shipping sheet is attached.`,
    { attachments: [{ filename: onboardingFilename(q, company), type: "application/pdf", content: Buffer.from(pdf) }] });
}
