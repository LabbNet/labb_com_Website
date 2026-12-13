import "server-only";
import { esc } from "@/lib/mail";
import { leadName, type LeadRow } from "@/lib/leads";
import { kitFor } from "@/lib/cppPricing";
import type { QuoteContract } from "@/lib/quoteContracts";
import { contractLink } from "@/lib/quoteContracts";
import {
  KIT_BOX, lineCents, money, packOf, quoteNumber, shipRate, shownDescription, totals,
  clientSignatureBlock, counterSignatureBlock, type QuoteItem, type SalesQuote,
} from "@/lib/salesQuotes";

// ---- The quote document (design v2) ----
// Cover page, then five sections and a summary, each on its own page:
// 1 Provider information, 2 Software (Labb Station or LabbHR), 3 Rapid test kits,
// 4 Laboratory, MRO, background screening and other services, 5 Contracts and agreements, then What is due, and when.
// Wording follows the prospect type: employer quotes never use clinic language.
// Prices appear only in the section tables and the summary.

export const PLATFORMS = [
  { value: "station", label: "Labb Station" },
  { value: "hr", label: "LabbHR" },
] as const;
export type Platform = (typeof PLATFORMS)[number]["value"];
export const isPlatform = (v: unknown): v is Platform => PLATFORMS.some((p) => p.value === v);
export const PROSPECTS = [
  { value: "clinic", label: "Clinic or collection site" },
  { value: "employer", label: "Employer" },
  { value: "other", label: "Other organization" },
] as const;
export type Prospect = (typeof PROSPECTS)[number]["value"];
export const isProspect = (v: unknown): v is Prospect => PROSPECTS.some((p) => p.value === v);
// From a lead's segment: clinics and collection sites, employers (and TPAs, labs, testing businesses), everyone else.
export function prospectFor(segment: string | null | undefined, kind?: string): Prospect {
  const s = String(segment || "");
  if (s === "collection-site") return "clinic";
  if (["employer", "tpa", "laboratory", "drug-testing-business"].includes(s)) return "employer";
  if (s) return "other";
  return kind === "clinic" ? "clinic" : kind === "employer" ? "employer" : "other";
}

// Which software lines belong to each platform. LabbHR includes everything in Labb Station.
export function softwareFits(i: { category?: string | null; name: string; sku?: string | null }, platform: string) {
  if (i.category !== "saas") return true;
  const n = `${i.name} ${i.sku || ""}`.toLowerCase();
  if (/labbpo|labbmd/.test(n)) return false;
  const hr = /labbhr|finance bundle/.test(n);
  return platform === "hr" ? hr : !hr;
}

export type Provider = { company?: string; address?: string; city?: string; state?: string; zip?: string; contact?: string; phone?: string; email?: string; about?: string };
type Rep = { name: string; email: string; phone: string | null; clinic?: string | null; logo_png?: string | null } | null;
type Q = SalesQuote & { platform?: string | null; prospect?: string | null; provider?: Provider | null };

const LABB = { name: "Labb", legal: "Ramsey Diagnostics Corporation d/b/a Labb", street: "2115 Granby Street", cityLine: "Norfolk, VA 23517", phone: "(877) 868-9967", email: "info@labb.com" };
const fmtDay = (d: Date | string) => new Date(d).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const isPng = (s: string | null | undefined) => !!s && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s);

// ---- Wording by prospect type ----
const WHO: Record<Prospect, string> = { clinic: "clinics and collection sites", employer: "employers", other: "organizations" };
const COVER_LEAD: Record<Prospect, string> = {
  clinic: "Objective rapid testing with paperless confirmation, for your clinic and the clients it serves.",
  employer: "Objective rapid testing with paperless confirmation, for a fair and consistent workplace program.",
  other: "Objective rapid testing with paperless confirmation, for a fair and consistent testing program.",
};
const WHY: Record<Prospect, [string, string][]> = {
  clinic: [["Less paperwork, fewer errors.", "No handwritten custody forms that get lost, filled out wrong or rejected by the lab."], ["Faster turnaround for your clients.", "Non-negative results go to the lab the same day, so your employer clients get confirmed results sooner."], ["More collections per day.", "Collectors skip the forms and move on to the next donor."], ["One record for audits and client reports.", "The screen, the custody form, the lab result and the MRO review stay together in one place."]],
  employer: [["Less paperwork for HR.", "No handwritten custody forms that get lost, filled out wrong or rejected by the lab."], ["Faster hiring decisions.", "Non-negative results go to the lab the same day, so hiring and return-to-work decisions don't wait on mail."], ["Fair to every applicant and employee.", "Results misread by eye are often cleared after confirmation. An objective read and easy confirmation keep good people in the pipeline."], ["One record for audits.", "The screen, the custody form, the lab result and the MRO review stay together in one place."]],
  other: [["Less paperwork, fewer errors.", "No handwritten custody forms that get lost, filled out wrong or rejected by the lab."], ["Faster results.", "Non-negative results go to the lab the same day, so decisions don't wait on mail."], ["Fair to every person.", "Results misread by eye are often cleared after confirmation. An objective read and easy confirmation protect everyone involved."], ["One record for audits.", "The screen, the custody form, the lab result and the MRO review stay together in one place."]],
};
const SOON = "Background screening <i>coming 2027</i>";
type Promo = { h: string; p: string; trio: [string, string][]; list: string[] };
const PROMO: Record<Platform, Record<Prospect, Promo>> = {
  station: {
    clinic: { h: "Read every client's tests the same way, every time.", p: "Labb Station turns a phone or tablet into an objective rapid test reader for your clinic. Every donor gets a consistent result, every collection is documented automatically, and your clients get results in minutes.",
      trio: [["Objective reads", "The reader does the reading, not a person. The same read for every donor and every client."], ["Every collection on file", "ID, steps and the test image saved for every donor, ready for client or audit review."], ["Send to lab in one tap", "Non-negative results go to the lab with an electronic chain of custody."]],
      list: ["Digital reader on your own phones and tablets", "Flex Testing: custom rapid and lab panels for each client", "eCCF for rapid and non-regulated lab tests", "Client portal, dashboards and co-branding", "Online certification programs for your collectors", SOON] },
    employer: { h: "Test in-house, with the same objective read for every employee.", p: "Labb Station turns a phone or tablet into an objective rapid test reader for your HR team. Results come in minutes and are documented automatically, so hiring and return-to-work decisions move faster and every employee gets a fair, consistent process.",
      trio: [["Objective reads", "The reader does the reading, not a person. The same read for every applicant and employee."], ["Every test on file", "ID, steps and the test image saved for every test, ready for any review."], ["Confirmation in one tap", "Non-negative results go to the lab from the app. No paper forms."]],
      list: ["Digital reader on your own phones and tablets", "Flex Testing: custom rapid and lab panels that match your policy", "eCCF for rapid and non-regulated lab tests", "Dashboards for your HR team", "Online certification programs for your collectors", SOON] },
    other: { h: "Every rapid test, read the same way every time.", p: "Labb Station turns a phone or tablet into an objective rapid test reader. The reader does the reading, not a person, so every person gets a consistent result and every collection is documented automatically.",
      trio: [["Objective reads", "Results in minutes, the same for every person."], ["Every collection on file", "ID, steps and the test image saved for every donor, ready for any review."], ["Send to lab in one tap", "Non-negative results go to the lab with an electronic chain of custody."]],
      list: ["Digital reader on your own phones and tablets", "Flex Testing: custom rapid and lab panels from one kit", "eCCF for rapid and non-regulated lab tests", "Dashboards and reporting", "Online certification programs for your collectors", SOON] },
  },
  hr: {
    clinic: { h: "Run the testing and grow your clinic, from one platform.", p: "LabbHR includes everything in Labb Station, plus the sales, marketing, contracting and accounting tools your clinic needs to win and keep employer clients.",
      trio: [["Find and close clients", "Sales tools to find, track and close new employer programs."], ["Contract and bill", "Contracting and accounting in the same place as the testing."], ["Pay less for lab work", "LabbHR clinics get Labb's discounted laboratory rates."]],
      list: ["Everything in Labb Station: objective reader, documentation, Flex Testing", "Marketing campaigns built for drug testing businesses", "Contracting and e-signature", "Accounting, with the optional Finance Bundle", "Expanded connectivity and more technology", "Access to One by Labb"] },
    employer: { h: "Run your whole drug testing program from one platform.", p: "LabbHR includes everything in Labb Station, plus contracting, billing and Labb's discounted laboratory rates, so your HR team manages testing in one place.",
      trio: [["Objective reads", "The same read for every applicant and employee, with every test on file."], ["Pay less for lab work", "LabbHR includes Labb's discounted laboratory rates."], ["Contracts and billing in one place", "Agreements, e-signature and accounting next to your testing records."]],
      list: ["Everything in Labb Station: objective reader, documentation, Flex Testing", "Discounted laboratory testing rates", "Contracting and e-signature", "Accounting, with the optional Finance Bundle", "Expanded connectivity and more technology", SOON] },
    other: { h: "Run testing, records and billing from one platform.", p: "LabbHR includes everything in Labb Station, plus contracting, accounting and Labb's discounted laboratory rates, all in one place.",
      trio: [["Objective reads", "The same read for every person, with every test on file."], ["Pay less for lab work", "LabbHR includes Labb's discounted laboratory rates."], ["Contracts and billing in one place", "Agreements, e-signature and accounting next to your testing records."]],
      list: ["Everything in Labb Station: objective reader, documentation, Flex Testing", "Discounted laboratory testing rates", "Contracting and e-signature", "Accounting, with the optional Finance Bundle", "Expanded connectivity and more technology", SOON] },
  },
};

const ICON = {
  setup: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  program: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v3H9zM9 13l2 2 4-4"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  support: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1"/><rect x="17" y="14" width="4" height="6" rx="1"/>',
  records: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
};
const icon = (k: keyof typeof ICON) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;

// Which section a line belongs to.
export type DocSection = "software" | "kits" | "services";
export function docSectionOf(i: { category?: string | null; billing: string }): DocSection {
  if (i.category === "rapid-kits") return "kits";
  if (i.billing === "invoiced" || i.category === "lab-mro" || i.category === "other-services") return "services";
  return "software";
}
export const SERVICE_GROUPS = ["Laboratory", "MRO", "Background screening", "Other services"] as const;
export function serviceGroup(i: { category?: string | null; name: string; unit?: string | null }) {
  if (i.category === "other-services") return "Other services";
  if (/background|criminal|motor vehicle|\bmvr\b|verification|sex offender/i.test(i.name)) return "Background screening";
  if (/\bmro\b|medical review/i.test(i.name)) return "MRO";
  if (i.category === "lab-mro") return "Laboratory";
  return "Other services";
}
const per = (u: string | null | undefined) => (u ? u.replace(/^per\s+/i, "") : "");
const BILLING_WORDS: Record<string, string> = { invoiced: "Billed as used", once: "One time", monthly: "Monthly" };

// MSRP and discount, shown on CPP member quotes when the client price is below MSRP.
const discountOf = (i: QuoteItem) => (i.msrp_cents && i.msrp_cents > i.unit_cents ? Math.round(((i.msrp_cents - i.unit_cents) / i.msrp_cents) * 1000) / 10 : 0);

export function renderQuoteV2(q: Q, allItems: QuoteItem[], lead: LeadRow, rep: Rep, contracts: QuoteContract[]) {
  const items = allItems.filter((i) => !i.excluded && softwareFits(i, q.platform || "station"));
  const platform: Platform = q.platform === "hr" ? "hr" : "station";
  const prospect: Prospect = q.prospect === "clinic" && !q.member_id ? "clinic" : q.prospect === "employer" ? "employer" : q.prospect === "clinic" ? "employer" : "other";
  const cpp = !!q.member_id;
  const partnerBills = cpp && q.payment_mode === "partner";
  const prov: Provider = q.provider || {};
  const partnerName = prov.company || rep?.clinic || rep?.name || "Your Labb partner";
  const platName = platform === "hr" ? "LabbHR" : "Labb Station";
  const t = totals(items, q.saas_term, shipRate(q));
  const det = ((lead.data as { details?: Record<string, string> } | null)?.details) || {};
  const client = lead.company || leadName(lead);
  const clientAddr = [det.address1, det.address2, [det.city || lead.city, det.state || lead.state].filter(Boolean).join(", ") + (det.zip ? ` ${det.zip}` : "")].map((x) => (x || "").trim()).filter(Boolean);
  const partnerAddr = [prov.address, [prov.city, prov.state].filter(Boolean).join(", ") + (prov.zip ? ` ${prov.zip}` : "")].map((x) => (x || "").trim()).filter(Boolean);
  const footer = cpp ? [partnerName, ...partnerAddr, prov.email].filter(Boolean).map((x) => esc(String(x))).join(" · ") : `${LABB.legal} · ${LABB.street}, ${LABB.cityLine} · ${LABB.email}`;
  const showMsrp = cpp && items.some((i) => discountOf(i) > 0);

  const sw = items.filter((i) => docSectionOf(i) === "software");
  // Every kit on the quote is listed with its price, the same kits the client can order under the quote,
  // including ones with no boxes chosen yet.
  const kits = items.filter((i) => docSectionOf(i) === "kits");
  const svc = items.filter((i) => docSectionOf(i) === "services");
  const hasContracts = contracts.length > 0;

  // ---- Cover ----
  const toc = [
    ["s1", "Section 1", "Provider information"], ["s2", "Section 2", `${platName} software`], ["s3", "Section 3", "Rapid test kits"],
    ["s4", "Section 4", "Lab, MRO, background screening and other services"], ...(hasContracts ? [["s5", "Section 5", "Contracts and agreements"]] : []), ["sum", "Summary", "What is due, and when"],
  ];
  const cover = `<section class="cover">
<div class="ct"><img class="clogo" src="/brand/labb-logo.png" alt="Labb"><h1>${platName} proposal and quote</h1><p class="clead">${COVER_LEAD[prospect]}</p></div>
<div class="cprep"><small>Prepared for</small><b>${esc(client)}</b>${lead.company && leadName(lead) !== lead.email ? `<span>${esc(leadName(lead))}</span>` : ""}
${cpp ? `<div class="cvacp"><small>Authorized Channel Partner</small><b>${esc(partnerName)}</b></div>` : ""}
<dl><dt>Quote</dt><dd>${quoteNumber(q)}</dd><dt>Date</dt><dd>${fmtDay(q.sent_at || q.created_at)}</dd><dt>Valid until</dt><dd>${fmtDay(q.expires_on)}</dd></dl></div>
<nav class="ctoc" aria-label="In this quote"><h2>In this quote</h2>${toc.map(([id, n, l]) => `<a href="#${id}" target="_self"><b>${n}</b>${esc(l)}</a>`).join("")}</nav>
<div class="cband"><div class="ctag">True Privacy with Real Protection&trade;<small>Drug testing technology by Labb</small></div><div class="addr">${cpp ? [partnerName, ...partnerAddr, prov.email].filter(Boolean).map((x) => esc(String(x))).join("<br>") : `${LABB.legal}<br>${LABB.street}, ${LABB.cityLine}<br>${LABB.email}`}</div></div>
</section>`;

  // ---- Section 1: Provider information ----
  const repLine = [rep?.name, rep?.phone, rep?.email].filter(Boolean).map((x) => esc(String(x))).join(" · ");
  const fromCard = cpp
    ? `<div class="card"><h3>Authorized Channel Partner</h3><div class="kv"><span class="n">${esc(partnerName)}</span>${partnerAddr.map((x) => `<br>${esc(x)}`).join("")}${prov.contact ? `<br>${esc(prov.contact)}` : ""}${prov.phone ? `<br>${esc(prov.phone)}` : ""}${prov.email ? `<br>${esc(prov.email)}` : ""}</div></div>`
    : `<div class="card"><h3>From</h3><div class="kv"><span class="n">Labb</span><br>${LABB.street}, ${LABB.cityLine}<br>${LABB.phone}<br>${LABB.email}${rep?.name ? `<br>Your Labb rep: ${esc(rep.name)}` : ""}</div></div>`;
  const forCard = `<div class="card"><h3>Prepared for</h3><div class="kv"><span class="n">${esc(client)}</span>${lead.company && leadName(lead) !== lead.email ? `<br>${esc(leadName(lead))}` : ""}${clientAddr.map((x) => `<br>${esc(x)}`).join("")}${lead.phone ? `<br>${esc(lead.phone)}` : ""}<br>${esc(lead.email)}</div></div>`;
  const about = cpp
    ? (prov.about ? `<div class="about"><h3>About ${esc(partnerName)}</h3><p>${esc(prov.about)}</p></div>` : "")
    : `<div class="about"><h3>About Labb</h3><p>Labb is a Norfolk, Virginia company that builds software and technology to help ${WHO[prospect]} better manage their drug testing programs. Labb's founder has worked in the drug testing industry since 1997. Labb makes its own rapid test kits, runs its own Labb technology, and connects clients to laboratory confirmation when a result needs it.</p></div>`;
  const contactLine = cpp ? [prov.contact || rep?.name, prov.phone || rep?.phone, prov.email || rep?.email].filter(Boolean).map((x) => esc(String(x))).join(" · ") : repLine;
  const support = `<div class="card"><h3>Support</h3><div class="sl2">
<div class="si">${icon("setup")}<div><b>Setup and onboarding</b>Included. Your account, user roles and logo are set up for you, and you get PDF training documents for your team.</div></div>
<div class="si">${icon("program")}<div><b>Program help</b>Labb helps you set up your testing program and keep it running by the rules.</div></div>
${contactLine ? `<div class="si">${icon("person")}<div><b>${cpp ? "Your partner contact" : "Your Labb rep"}</b>${contactLine}</div></div>` : ""}
<div class="si">${icon("support")}<div><b>Labb support</b>${LABB.phone} · ${LABB.email}</div></div>
<div class="si">${icon("records")}<div><b>Results and records</b>Client login at labbreport.com</div></div></div></div>`;
  const guide = prospect === "clinic" ? "The Clinic Owners Guidebook, a complete drug testing manual updated every quarter." : prospect === "employer" ? "Free industry guidebooks for employers: construction, manufacturing, logistics and more." : "Free guidebooks on drug testing, written for the people who run testing programs.";
  const training = `<div class="card"><h3>Training</h3><div class="trh"><p>Labb training is written guidebooks (PDF), each paired with an online certification exam. There are no videos to sit through, so your team learns at its own pace.</p><img src="/img/${prospect === "clinic" ? "clinic-owners" : "employers"}-drug-testing-guidebook.webp" alt="Labb guidebook cover"></div>
<ul class="plus"><li>Every chapter ends with an exam. About 85% passes and opens the next chapter.</li><li>Progress saves to each learner's Labb account, so they can stop and pick up on any device.</li><li>${guide}</li></ul></div>`;
  const series = new Set(kits.filter((i) => i.qty > 0).map((i) => kitFor(i.sku) ?? kitFor(i.name)).filter(Boolean).map((k) => k!.series));
  const certs: string[][] = [["Collectors", `${platName} software`, platform === "hr" ? "Sales, marketing, contracting and accounting tools, plus every Labb Station workflow." : "Setting up a test, guided collection, reading the device and sending non-negatives to the lab.", "Included"]];
  if (series.has("UA Series")) certs.push(["Collectors", "UA Series urine cups", "Cup collection, temperature and validity checks, reading each side, and lab confirmation.", "Included"]);
  if (series.has("OR Series")) certs.push(["Collectors", "OR Series oral fluid (eTest Swab)", "Observed oral fluid collection, saturation and reading the device.", "Included"]);
  if (series.has("ORF Series")) certs.push(["Collectors", "ORF Series oral fluid (OraFlo)", "OraFlo collection, masked drug codes, read times and lab confirmation.", "Included"]);
  if (svc.some((i) => serviceGroup(i) === "Background screening")) certs.push([prospect === "clinic" ? "Clinic owners" : "HR teams", "Background Screening", "How background checks work and what the law requires before you offer or order them.", "Available"]);
  const s1 = `<section class="s" id="s1">${head(1, "Provider information")}
<div class="two">${fromCard}${forCard}</div>${about}
<div class="two st">${support}${training}</div>
<div class="certs"><h3>Certifications for your team</h3><table class="t"><thead><tr><th>Who</th><th>Certification</th><th>What it covers</th><th>With this quote</th></tr></thead><tbody>${certs.map((r) => `<tr><td>${r[0]}</td><td><b>${r[1]}</b></td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join("")}</tbody></table>
<p class="fp">Labb certifications cover company (non-DOT) testing. They do not qualify anyone to perform a DOT or other regulated collection or alcohol test.</p></div>
</section>`;

  // ---- Section 2: Software ----
  const pr = PROMO[platform][prospect];
  const pic = platform === "hr"
    ? `<img src="/brand/labbhr-logo.png" alt="LabbHR" class="hrlogo">`
    : `<img src="/graphics/pros/labb-station-tablet-etest-cups-oral-swabs-drug-testing.webp" alt="Labb Station on a tablet and phone with Labb rapid urine cups and oral fluid swabs">`;
  const promo = `<div class="promo"><div><h3>${pr.h}</h3><p>${pr.p}</p><ul class="feat">${pr.trio.map(([a, b]) => `<li><b>${a}.</b> ${b}</li>`).join("")}</ul></div><div class="pic">${pic}</div></div><ul class="feat2">${pr.list.map((x) => `<li>${x}</li>`).join("")}</ul>`;
  const cols = showMsrp ? 6 : 4;
  const sub = (l: string, v: string, cls = "") => `<tr class="sub${cls ? ` ${cls}` : ""}"><td colspan="${cols - 1}">${l}</td><td class="num">${v}</td></tr>`;
  const priceCells = (i: QuoteItem, unitLabel: string) => {
    const mo = i.billing === "monthly" ? " /mo" : "";
    const price = i.unit_cents ? `${money(packOf(i) > 1 ? i.unit_cents : i.unit_cents)}${mo}${unitLabel ? `<span class="d">${unitLabel}</span>` : ""}` : "Included";
    if (!showMsrp) return `<td class="num">${price}</td>`;
    const d = discountOf(i);
    return `<td class="num">${i.msrp_cents ? `${money(i.msrp_cents)}${mo}` : i.unit_cents ? `${money(i.unit_cents)}${mo}` : "Included"}</td><td class="num">${d ? `${d}%` : ""}</td><td class="num">${price}</td>`;
  };
  const thPrice = (label: string) => (showMsrp ? `<th class="num">MSRP</th><th class="num">Discount</th><th class="num">Your price</th>` : `<th class="num">${label}</th>`);
  let swMonthly = 0, swOnce = 0, saveM = 0, saveO = 0;
  const swRows = sw.map((i) => {
    const total = lineCents(i);
    if (i.billing === "monthly") swMonthly += total; else swOnce += total;
    const save = i.msrp_cents && i.msrp_cents > i.unit_cents ? (i.msrp_cents - i.unit_cents) * i.qty * packOf(i) : 0;
    if (i.billing === "monthly") saveM += save; else saveO += save;
    const desc = shownDescription(i);
    return `<tr><td>${i.sku ? `<span class="sku">${esc(i.sku)}</span> ` : ""}${esc(i.name)}${desc ? `<span class="d">${esc(desc)}</span>` : ""}</td>${priceCells(i, "")}<td class="num">${i.qty ? i.qty.toLocaleString() : "Optional"}</td><td class="num">${i.qty ? (i.unit_cents ? `${money(total)}${i.billing === "monthly" ? " /mo" : ""}` : "Included") : ""}</td></tr>`;
  }).join("");
  const termRow = t.monthly && t.term.months > 1 ? sub(`Software billed ${t.term.value} (${Math.round(t.term.discount * 100)}% off)`, `${money(t.saas)} per ${t.term.period}`) : "";
  const swTable = sw.length
    ? `<table class="t"><thead><tr><th>Item</th>${thPrice("Price")}<th class="num">Qty</th><th class="num">Total</th></tr></thead><tbody>${swRows}${sub("Software, monthly", `${money(swMonthly)} /mo`)}${termRow}${sub("Hardware and setup, one time", money(swOnce))}${showMsrp && (saveM || saveO) ? sub("You save off MSRP", [saveM ? `${money(saveM)} /mo` : "", saveO ? `${money(saveO)} one time` : ""].filter(Boolean).join(" + "), "save") : ""}</tbody></table>`
    : `<p class="lede">No software on this quote.</p>`;
  const cross = platform === "station" && prospect === "clinic" && !cpp
    ? `<div class="cross"><img src="/brand/labbhr-logo.png" alt="LabbHR"><div><b>Want to grow your clinic?</b> LabbHR includes everything in Labb Station plus sales, marketing, contracting and accounting tools and discounted lab rates. Ask your rep for a LabbHR quote.</div></div>` : "";
  const s2 = `<section class="s alt" id="s2">${head(2, `Software: ${platName}`)}${promo}${swTable}${cross}</section>`;

  // ---- Section 3: Rapid test kits ----
  let kitTotal = 0, saveK = 0;
  const groups: [string, QuoteItem[]][] = [
    ["Rapid urine tests", kits.filter((i) => (kitFor(i.sku) ?? kitFor(i.name))?.specimen !== "Oral fluid")],
    ["Rapid oral fluid tests", kits.filter((i) => (kitFor(i.sku) ?? kitFor(i.name))?.specimen === "Oral fluid")],
  ];
  const kitRows = groups.filter(([, g]) => g.length).map(([label, g]) => `<tr class="grp"><td colspan="${cols}">${label}</td></tr>` + g.map((i) => {
    const kit = kitFor(i.sku) ?? kitFor(i.name);
    const total = lineCents(i);
    kitTotal += total;
    if (i.msrp_cents && i.msrp_cents > i.unit_cents) saveK += (i.msrp_cents - i.unit_cents) * i.qty * KIT_BOX;
    const drugs = kit ? kit.drugs.map((d) => `<abbr title="${esc(d.name)}">${esc(d.code)}</abbr> ${esc(d.cutoff.replace(/\s*ng\/mL/i, ""))}`).join(", ") : "";
    const img = kit?.image ? `<span class="kc"><img src="${esc(kit.image)}" alt="${esc(kit.code)} kit"></span>` : "";
    const desc = shownDescription(i).replace(/\s*Includes lab confirmation and MRO review\.?\s*/i, " ").replace(/\s*Sold 25 per box\.?\s*/i, " ").trim();
    return `<tr><td><div class="kit">${img}<div>${esc(i.name)}${desc ? `<span class="d">${esc(desc)}</span>` : ""}${drugs ? `<p class="drs"><span>Drugs and cutoffs (ng/mL):</span> ${drugs}</p>` : ""}<p class="fp">Includes lab confirmation of non-negative results and MRO review, up to a 5% positive rate.</p></div></div></td>${priceCells(i, "per test")}<td class="num">${i.qty ? `${i.qty.toLocaleString()}<span class="d">${(i.qty * KIT_BOX).toLocaleString()} tests</span>` : `<span class="d">Optional</span>`}</td><td class="num">${i.qty ? money(total) : ""}</td></tr>`;
  }).join("")).join("");
  const shipRow = t.boxes ? `<tr><td colspan="${cols - 1}">Shipping<span class="d">${t.boxes} ${t.boxes === 1 ? "box" : "boxes"} at ${money(shipRate(q))}</span></td><td class="num">${money(t.shipping)}</td></tr>` : "";
  const kitTable = kits.length
    ? `<table class="t"><thead><tr><th>Kit</th>${thPrice("Per test")}<th class="num">Boxes of ${KIT_BOX}</th><th class="num">Total</th></tr></thead><tbody>${kitRows}${shipRow}${sub("Test kits total", money(kitTotal + t.shipping))}${showMsrp && saveK ? sub("You save off MSRP", money(saveK), "save") : ""}</tbody></table>`
    : `<p class="lede">No rapid test kits on this quote yet.</p>`;
  const s3 = `<section class="s" id="s3">${head(3, "Rapid test kits")}
<div class="proc"><h3>Rapid testing with paperless confirmation</h3><p>Every Labb kit is read by Labb Station, and any non-negative result goes to the lab from the app. There are no paper custody forms to fill out, ship or keep track of.</p>
<ol class="steps"><li><b>Collect and read</b>Collect the specimen and read the kit with Labb Station. The result is ready in minutes, with the image on file.</li><li><b>Send to Lab</b>For a non-negative result, one tap sends it to the lab. The order, electronic custody form and collection record are created for you. You only package the specimen.</li><li><b>Confirmed and reviewed</b>The lab confirms the result and the MRO reviews it. Both are included in the kit price.</li></ol>
<div class="why"><h4>Why it matters</h4><ul>${WHY[prospect].map(([a, b]) => `<li><b>${a}</b> ${b}</li>`).join("")}</ul></div></div>
${kitTable}</section>`;

  // ---- Section 4: Services ----
  let svcOnce = 0, svcMonthly = 0;
  const svcRows = SERVICE_GROUPS.map((g) => {
    const rs = svc.filter((i) => serviceGroup(i) === g);
    if (!rs.length) return "";
    return `<tr class="grp"><td colspan="3">${g}</td></tr>` + rs.map((i) => {
      if (i.billing === "once") svcOnce += lineCents(i);
      if (i.billing === "monthly") svcMonthly += lineCents(i);
      const desc = shownDescription(i);
      const u = per(i.unit);
      return `<tr><td>${esc(i.name)}${desc ? `<span class="d">${esc(desc)}</span>` : ""}</td><td class="num">${i.unit_cents ? `${money(i.unit_cents)}${u ? ` per ${esc(u)}` : ""}` : "Ask your rep"}</td><td>${BILLING_WORDS[i.billing] || ""}${i.billing !== "invoiced" && i.qty ? `<span class="d">Qty ${i.qty}</span>` : ""}</td></tr>`;
    }).join("");
  }).join("");
  const s4 = `<section class="s alt" id="s4">${head(4, "Laboratory, MRO, background screening and other services")}
<p class="lede">Billed monthly as used, after each service is complete. Nothing in this section is charged at acceptance unless it is marked one time or monthly.</p>
${svc.length ? `<table class="t"><thead><tr><th>Service</th><th class="num">Price</th><th>Billing</th></tr></thead><tbody>${svcRows}</tbody></table>` : `<p class="lede">No services on this quote.</p>`}</section>`;

  // ---- Section 5: Contracts ----
  const s5 = hasContracts ? `<section class="s" id="s5">${head(5, "Contracts and agreements")}
<p class="lede">These agreements are part of this quote. Signing the quote accepts each of them. Open each one to read it before you sign.</p>
<table class="t"><thead><tr><th>Agreement</th><th>Version</th><th></th></tr></thead><tbody>${contracts.map((c) => `<tr><td><b>${esc(c.title)}</b><span class="d">PDF</span></td><td>${esc(c.version)}</td><td class="num"><a href="${contractLink(c.id, q.token)}" target="_blank" rel="noreferrer">Open PDF</a></td></tr>`).join("")}</tbody></table></section>` : "";

  // ---- Summary ----
  const save = saveO + saveK;
  const sumRows = [
    `<tr><td>Section 2, software</td><td class="num">${money(swMonthly)} per month${t.term.months > 1 && t.monthly ? `<span class="d">billed ${t.term.value}: ${money(t.saas)} per ${t.term.period}</span>` : ""}<span class="d">plus ${money(swOnce)} hardware and setup, one time</span></td></tr>`,
    `<tr><td>Section 3, rapid test kits</td><td class="num">${money(kitTotal + t.shipping)}<span class="d">one time${t.shipping ? ", with shipping" : ""}</span></td></tr>`,
    `<tr><td>Section 4, services</td><td class="num">Billed monthly as used${svcOnce || svcMonthly ? `<span class="d">plus ${[svcOnce ? `${money(svcOnce)} one time` : "", svcMonthly ? `${money(svcMonthly)} per month` : ""].filter(Boolean).join(" and ")}</span>` : ""}</td></tr>`,
    showMsrp && (save || saveM) ? `<tr class="save"><td>Your savings off MSRP</td><td class="num">${money(save)}${saveM ? `<span class="d">plus ${money(saveM)} per month on software</span>` : ""}</td></tr>` : "",
    partnerBills
      ? `<tr class="due"><td>Billing<span class="d">No payment is collected with this quote. ${esc(partnerName)} will invoice you directly.</span></td><td class="num">Billed by ${esc(partnerName)}</td></tr>`
      : `<tr class="due"><td>Due at acceptance<span class="d">${cpp ? "Paid to Labb by credit card when you sign. " : ""}Hardware, kits and the first ${t.term.period} of software. Taxes added at checkout.</span></td><td class="num">${money(t.dueToday)}</td></tr>`,
  ].join("");
  const sigs = `<div class="sigs"><div><small>Client</small>${clientSignatureBlock(q)}</div>${partnerBills ? "" : `<div><small>${cpp ? `${esc(partnerName)}, Labb Authorized Channel Partner` : "Labb"}</small>${cpp && isPng(rep?.logo_png) ? `<img class="plogo" src="${rep!.logo_png}" alt="${esc(partnerName)}">` : ""}${counterSignatureBlock(q)}</div>`}</div>`;
  const summary = `<section class="s${hasContracts ? " alt" : ""}" id="sum">${head(0, "What is due, and when")}<table class="sumt"><tbody>${sumRows}</tbody></table>
<p class="fp">${partnerBills ? "Your signature completes this quote." : "Sign below this quote on labb.com, then pay the amount due by credit card to complete your order."}${hasContracts ? " Signing also accepts the agreements in Section 5." : ""} Prices are valid until ${fmtDay(q.expires_on)}.</p>${sigs}</section>`;

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(q.title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700;800&display=swap"><style>${CSS}</style></head>
<body><main class="doc">${cover}${s1}${s2}${s3}${s4}${s5}${summary}<footer class="df">${footer}<span>${quoteNumber(q)}</span></footer></main></body></html>`;
}

// Section header band: dark gray and orange, alternating. 0 is the summary.
function head(n: number, title: string) {
  return `<div class="sh"><div class="sl">${n ? `Section ${n}` : "Summary"}</div><h2>${esc(title)}</h2></div>`;
}

const CSS = `
*{box-sizing:border-box}html,body{margin:0}body{font-family:Poppins,Arial,Helvetica,sans-serif;color:#404951;background:#eef1f2;font-size:14px;line-height:1.5;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.doc{max-width:900px;margin:0 auto;padding:20px 12px 28px}
.cover,.s{background:#fff;border-radius:4px;box-shadow:0 1px 3px rgba(0,0,0,.08);margin:0 0 20px;padding:0 48px 40px;overflow:hidden}
.cover{padding:56px 48px 0;display:flex;flex-direction:column;min-height:1050px}
.clogo{height:58px;width:auto;display:block;margin-bottom:56px}
.cover h1{font-size:38px;line-height:1.15;font-weight:800;margin:0 0 12px;letter-spacing:-.5px}.clead{font-size:16px;color:#5f6a74;margin:0;max-width:560px}
.cprep{margin:56px 0 0;border-top:1px solid #dfe5e5;padding-top:22px}.cprep small,.cvacp small{display:block;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#7a858e;font-weight:600}
.cprep>b{display:block;font-size:22px;margin:2px 0 0}.cprep>span{display:block;color:#5f6a74}.cvacp{margin-top:16px}.cvacp b{font-size:16px}
.cprep dl{display:grid;grid-template-columns:repeat(3,auto);justify-content:start;column-gap:40px;margin:20px 0 0}.cprep dt{font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#7a858e;font-weight:600;grid-row:1}.cprep dd{margin:0;font-weight:600;grid-row:2}
.ctoc{margin:40px 0 0;border-top:1px solid #dfe5e5;padding-top:18px}.ctoc h2{font-size:13px;letter-spacing:1px;text-transform:uppercase;color:#7a858e;margin:0 0 8px}
.ctoc a{display:flex;gap:16px;padding:8px 0;border-bottom:1px solid #eef1f2;color:#404951;text-decoration:none}.ctoc a b{width:90px;flex:none;color:#CF743C;font-weight:600}
.cband{margin:auto -48px 0;padding:20px 48px;border-top:1px solid #dfe5e5;display:flex;justify-content:space-between;gap:20px;font-size:12.5px;color:#5f6a74}.ctag{font-weight:600;color:#404951}.ctag small{display:block;font-weight:400;color:#7a858e}.addr{text-align:right}
.sh{background:#404951;color:#fff;margin:0 -48px 26px;padding:22px 48px}.alt .sh{background:#CF743C}
.sl{font-size:12px;font-weight:600;letter-spacing:.5px;opacity:.9}.sh h2{margin:2px 0 0;font-size:24px;line-height:1.25;font-weight:700}
h3{font-size:15px;margin:0 0 8px}.lede{color:#5f6a74;margin:0 0 16px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-bottom:18px}
.card{border-top:2px solid #404951;padding-top:12px}.kv{font-size:13.5px}.kv .n{font-weight:700;font-size:15px}
.about{margin:4px 0 18px}.about p{margin:0;font-size:13.5px}
.sl2{display:grid;gap:10px}.si{display:flex;gap:10px;font-size:13px}.si b{display:block}.ic{width:22px;height:22px;flex:none;fill:none;stroke:#CF743C;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;margin-top:2px}
.trh{display:flex;gap:14px;align-items:flex-start}.trh p{margin:0;font-size:13px}.trh img{width:86px;height:auto;flex:none;border:1px solid #dfe5e5}
.plus{margin:10px 0 0;padding-left:18px;font-size:13px}.plus li{margin-bottom:4px}
.certs{margin-top:8px}.fp{font-size:11.5px;color:#7a858e;margin:8px 0 0}
table.t,table.sumt{width:100%;border-collapse:collapse;font-size:13.5px;margin:6px 0 0}
.t th{text-align:left;font-size:11.5px;font-weight:600;color:#5f6a74;border-bottom:1.5px solid #404951;padding:8px 8px}.t td{padding:10px 8px;border-bottom:1px solid #e3e7ea;vertical-align:top}
.num{text-align:right;white-space:nowrap}.d{display:block;font-size:12px;color:#7a858e;white-space:normal}.sku{font-weight:600}
.t tr.grp td{font-weight:700;font-size:12px;letter-spacing:.5px;text-transform:uppercase;color:#5f6a74;padding-top:16px;border-bottom:1px solid #c8d3d3}
.t tr.sub td{font-weight:600;border-bottom:0;padding:6px 8px}.t tr.sub:first-of-type td{}.t tr.save td{color:#2c7a43}
.promo{display:grid;grid-template-columns:1.2fr 1fr;gap:24px;align-items:center;margin-bottom:12px}.promo h3{font-size:20px;line-height:1.3;margin:0 0 8px}.promo p{margin:0 0 10px;font-size:13.5px}
.feat{margin:0;padding-left:18px;font-size:13px}.feat li{margin-bottom:4px}.pic img{width:100%;height:auto;display:block}.pic img.hrlogo{max-height:200px;width:auto;margin:auto}
.feat2{columns:2;column-gap:24px;margin:0 0 18px;padding:12px 0 0 18px;border-top:1px solid #e3e7ea;font-size:13px}.feat2 li{margin-bottom:4px;break-inside:avoid}.feat2 i{color:#7a858e}
.cross{display:flex;gap:16px;align-items:center;border-top:1px solid #e3e7ea;margin-top:20px;padding-top:14px;font-size:13px}.cross img{height:44px;width:auto}
.proc{margin-bottom:18px}.proc p{margin:0 0 10px;font-size:13.5px}.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:12px 0;padding:0;list-style:none;counter-reset:s}
.steps li{counter-increment:s;font-size:12.5px;border-top:2px solid #CF743C;padding-top:8px}.steps li b{display:block;font-size:13.5px}.steps li b:before{content:counter(s) ". "}
.why h4{font-size:13.5px;margin:12px 0 6px}.why ul{margin:0;padding-left:18px;font-size:13px}.why li{margin-bottom:4px}
.kit{display:flex;gap:12px}.kc{width:56px;height:56px;flex:none;display:flex;align-items:center;justify-content:center}.kc img{max-width:56px;max-height:56px}
.drs{margin:6px 0 0;font-size:11.5px}.drs span{font-weight:600}abbr{text-decoration:none}
.sumt td{padding:12px 8px;border-bottom:1px solid #e3e7ea;vertical-align:top}.sumt tr.due td{border-top:2px solid #404951;border-bottom:0;font-weight:700;font-size:16px;padding-top:14px}.sumt tr.save td{color:#2c7a43}
.sigs{display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-top:30px}.sigs small{display:block;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#7a858e;font-weight:600;margin-bottom:6px}
.esig{min-height:70px;border-bottom:1px solid #404951;padding-bottom:6px}.esig img{max-height:60px;display:block}.esig .who{font-size:12.5px}.esig .pending{color:#7a858e;font-size:12.5px;padding-top:30px}.plogo{max-height:40px;max-width:180px;display:block;margin-bottom:6px}
.df{display:flex;justify-content:space-between;gap:12px;font-size:11.5px;color:#7a858e;padding:4px 4px 0}
a{color:#3f73b9}
@media (max-width:640px){.cover,.s{padding:0 18px 26px}.cover{padding-top:32px;min-height:0}.sh{margin:0 -18px 20px;padding:18px}.cband{margin:30px -18px 0;padding:16px 18px;flex-direction:column}.addr{text-align:left}
.two,.promo,.steps,.sigs{grid-template-columns:1fr}.feat2{columns:1}.cover h1{font-size:28px}.cprep dl{column-gap:18px}
.t thead{display:none}.t,.t tbody,.t tr,.t td{display:block;width:100%}.t tr{border-bottom:1px solid #e3e7ea;padding:6px 0}.t td{border:0;padding:3px 0;text-align:left}.t td.num{text-align:left}}
@media print{@page{size:letter;margin:.35in}body{background:#fff;font-size:12px}.doc{max-width:none;padding:0}.cover,.s{box-shadow:none;border-radius:0;margin:0;padding:0 0 18px;break-after:page}.cover{min-height:9.9in;padding-top:.3in}.sh,.cband{margin-left:0;margin-right:0;padding-left:18px;padding-right:18px}.t tr{break-inside:avoid}.df{display:none}}
`;
