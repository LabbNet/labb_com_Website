export const site = {
  name: "Labb",
  url: (process.env.NEXT_PUBLIC_SITE_URL || "https://labb.com").replace(/\/$/, ""),
  legalName: "Ramsey Diagnostics Corporation d/b/a Labb",
  tagline: "Rapid drug testing, read by a reader, not a person.",
  description:
    "Labb helps employers run rapid drug testing in-house. Oral fluid and urine screens read by the Labb Station digital reader, with results in minutes and documented automatically.",
  email: "info@labb.com",
  phone: "(877) 868-9967",
  phoneHref: "tel:+18778689967",
  address: {
    street: "2115 Granby Street",
    city: "Norfolk",
    region: "VA",
    postal: "23517",
    country: "US",
  },
  clientLogin: "https://labbreport.com/screener/login",
  patent: "US PAT 10,340,032",
  foundingDate: "2017",
  founder: { name: "James Ramsey", jobTitle: "CEO" },
};

// Structured data (JSON-LD) nodes shared across pages. AI assistants and search engines read these.
export const ORG_ID = `${site.url}/#org`;
export const FOUNDER_ID = `${site.url}/#james-ramsey`;
export const founderLd = { "@type": "Person", "@id": FOUNDER_ID, name: site.founder.name, jobTitle: site.founder.jobTitle, worksFor: { "@id": ORG_ID }, sameAs: ["https://www.linkedin.com/in/james-ramsey-96a11b21/"] };
// The named author for an article: its own author field, or James Ramsey when it just says "Labb".
export function authorLd(name?: string | null) {
  const n = (name || "").trim();
  if (!n || /^labb$/i.test(n) || n === site.founder.name) return founderLd;
  return { "@type": "Person", name: n, worksFor: { "@id": ORG_ID } };
}
export const authorName = (name?: string | null) => (!name || /^labb$/i.test(name.trim()) ? site.founder.name : name.trim());
// Labb Station's patent, as a structured property.
export const patentLd = { "@type": "PropertyValue", name: "Patent", value: "US Patent 10,340,032", description: "Labb Station rapid screen reader" };

export const nav = [
  // The big split: employers (test in-house or hire a clinic) vs testing professionals.
  {
    label: "For employers",
    base: ["/employers", "/industries"],
    children: [
      { href: "/employers", label: "Overview" },
      { href: "/employers/in-house", label: "Test in-house" },
      { href: "/employers/clinic", label: "Use a clinic" },
      { href: "/employers#contact", label: "Request a consultation" },
    ],
  },
  {
    label: "For testing pros",
    base: ["/testing-professionals", "/collection-sites", "/tpas", "/laboratories", "/corrections", "/treatment-recovery"],
    children: [
      { href: "/testing-professionals", label: "Overview" },
      { href: "/collection-sites", label: "Clinics and collection sites" },
      { href: "/tpas", label: "TPAs" },
      { href: "/laboratories", label: "Laboratories" },
      { heading: "Programs" },
      { href: "/corrections", label: "Corrections" },
      { href: "/treatment-recovery", label: "Treatment and recovery" },
    ],
  },
  {
    label: "Software",
    base: ["/find-your-platform", "/compare", "/platforms", "/labb-station", "/labbhr"],
    children: [
      { href: "/find-your-platform", label: "Find your platform" },
      { href: "/compare", label: "Labb Station vs LabbHR" },
    ],
  },
  {
    label: "Test kits",
    href: "/test-kits",
    base: ["/test-kits"],
  },
  {
    label: "Training",
    base: ["/resources", "/news", "/drugs", "/ask", "/faq"],
    children: [
      { href: "/ask", label: "Ask Labb" },
      { href: "/faq", label: "FAQ" },
      { href: "/training", label: "Training and education" },
      { href: "/certifications", label: "Certifications" },
      { href: "/drugs", label: "Drug profiles" },
      { href: "/news", label: "News and insights" },
    ],
  },
  {
    label: "Partner program",
    base: ["/channel-partner-program", "/members"],
    children: [
      { href: "/channel-partner-program", label: "Overview" },
      { href: "/channel-partner-program/program-details", label: "Program Details" },
      { href: "/channel-partner-program/get-started", label: "Get Started" },
      { href: "/login?next=/members", label: "Login" },
    ],
  },
  // Quick Test is off the main menu for now; the page still works at /quick-test.
] as const;

export function absoluteUrl(path = "/") {
  return `${site.url}${path.startsWith("/") ? path : `/${path}`}`;
}

// CPP member support contacts (member area only).
// CPP support inbox: shown on member pages and used as the reply-to on CPP emails.
export const cppEmail = "LCPPS@labb.com";

