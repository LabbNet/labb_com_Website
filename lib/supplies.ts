// Testing supplies sold alongside the rapid test kits (not read by Labb Station), with their product photos.
// Shown on the Test Kits page and on the CPP pricing cards. Facts are from the product packaging.
export type Supply = { slug: string; sku: string; name: string; image: string; alt: string; w: number; h: number; pack: string; summary: string; facts: string[] };

export const SUPPLIES: Supply[] = [
  {
    slug: "alco-screen-02",
    sku: "AS-02",
    name: "Alco-Screen 02 saliva alcohol test",
    image: "/img/products/alco-screen-02-saliva-alcohol-test-as-02.webp",
    alt: "Alco-Screen 02 saliva alcohol screening test (AS-02), box of 24 single foil packages",
    w: 600, h: 600,
    pack: "24 per box",
    summary: "A simple 4 minute saliva screen for alcohol. Pair it with any urine cup or oral fluid test that doesn't include alcohol.",
    facts: ["Results in 4 minutes", "Detects a blood alcohol concentration (BAC) of 0.02% or higher", "CLIA waived", "24 single foil packages per box", "Store at 50 to 80°F. Do not freeze"],
  },
  {
    slug: "quantisal",
    sku: "QUANTISAL",
    name: "Quantisal oral fluid collection device",
    image: "/img/products/quantisal-oral-fluid-collection-device-lab-confirmation.webp",
    alt: "Quantisal oral fluid collection device with its transport tube, used to send a confirmation sample to the lab",
    w: 410, h: 356,
    pack: "10 per pack",
    summary: "Collects the oral fluid sample sent to the laboratory to confirm a non-negative oral fluid screen, including OraFlo.",
    facts: ["The collector's indicator turns blue when enough sample is collected", "Sealed in its transport tube and sent to the lab for confirmation", "Used for OraFlo confirmations, linked to the kit's QR code", "10 per pack"],
  },
];

// The supply a price list item is for, by SKU or name.
export function supplyFor(i: { sku?: string | null; name?: string | null }) {
  const sku = (i.sku || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const name = (i.name || "").toLowerCase();
  if (sku === "AS02" || /alco-?screen|alcohol screen/.test(name)) return SUPPLIES[0];
  if (sku.startsWith("QUANTISAL") || /quantisal/.test(name)) return SUPPLIES[1];
  return null;
}

// Pictures for other price list items that aren't kits or supplies: the product logos, and icons for lab confirmation.
const ITEM_IMAGES: { test: (sku: string, name: string) => boolean; image: string; alt: string }[] = [
  { test: (sku, name) => sku.startsWith("LHR") || /labbhr/.test(name), image: "/img/products/labbhr-logo-workplace-drug-testing-software.webp", alt: "LabbHR logo" },
  { test: (sku, name) => sku.startsWith("LS") || /labb station/.test(name), image: "/img/products/labb-logo-labb-station-digital-drug-test-reader.webp", alt: "Labb logo, Labb Station" },
  { test: (_s, name) => /confirm/.test(name) && /urine/.test(name), image: "/img/products/urine-drug-test-lab-confirmation-per-drug-icon.svg", alt: "Urine drug test lab confirmation icon" },
  { test: (_s, name) => /confirm/.test(name) && /oral/.test(name), image: "/img/products/oral-fluid-drug-test-lab-confirmation-per-drug-icon.svg", alt: "Oral fluid drug test lab confirmation icon" },
];
// The picture for a price list item that isn't a test kit: a supply's photo, a product logo or an icon.
export function itemImage(i: { sku?: string | null; name?: string | null }): { image: string; alt: string } | null {
  const s = supplyFor(i);
  if (s) return { image: s.image, alt: s.alt };
  const sku = (i.sku || "").toUpperCase();
  const name = (i.name || "").toLowerCase();
  return ITEM_IMAGES.find((r) => r.test(sku, name)) ?? null;
}
