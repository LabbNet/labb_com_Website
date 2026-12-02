import type { Metadata } from "next";
import { SUPPLIES } from "@/lib/supplies";
import { AskBanner } from "@/components/AskBanner";
import { Breadcrumbs, CtaBand, JsonLd } from "@/components/ui";
import Image from "next/image";
import Link from "next/link";
import { KitShowcase } from "@/components/KitShowcase";
import { KitMatrix } from "@/components/KitMatrix";
import { publishedKits } from "@/lib/kits";
import { absoluteUrl } from "@/lib/site";

export const metadata: Metadata = {
  title: "Rapid Drug Test Kits: Oral Fluid and Urine Panels",
  description:
    "Compare Labb rapid drug test kits: eTest Cup urine screens, eTest Swab and OraFlo oral fluid devices. Every kit is customizable from 1 to 23 drugs and alcohol, with cutoffs for every drug.",
  alternates: { canonical: "/test-kits" },
};

export default function Page() {
  return (
    <>
      <section className="ks-hero">
        <div className="wrap ks-hero-in">
          <div>
            <span className="eyebrow">Labb test kits</span>
            <h1>Rapid drug tests, built to be read right.</h1>
            <p className="lede">
              Urine and oral fluid kits, each designed for an objective read on Labb Station. Every kit is customizable, from 1 to 23 drugs
              and alcohol. Pick a kit to see its panel, cutoffs and data sheet.
            </p>
            <ul className="ks-facts">
              <li><strong>{publishedKits.length}</strong> kits</li>
              <li><strong>{publishedKits.filter((k) => k.specimen === "Urine").length}</strong> urine</li>
              <li><strong>{publishedKits.filter((k) => k.specimen === "Oral fluid").length}</strong> oral fluid</li>
              <li><strong>1 to 23</strong> drugs and alcohol</li>
            </ul>
            <div className="btn-row">
              <Link href="/get-a-quote" className="btn btn-primary">Get a quote</Link>
              <a href="#compare" className="btn btn-outline">Compare drugs and cutoffs</a>
            </div>
          </div>
          <Image src="/graphics/home/digital-rapid-drug-test-reader-technology.webp" alt="Labb Urine eTest cups and the Oral eTest OR:06A oral fluid test" width={1565} height={758} priority sizes="(max-width: 900px) 92vw, 640px" className="ks-hero-img" />
        </div>
      </section>
      <AskBanner />
      <Breadcrumbs items={[{ name: "Test kits", href: "/test-kits" }]} />
      <section className="wrap">
        <div className="custom-strip">
          <div className="custom-text">
            <strong>Every Labb kit is customizable.</strong>
            <span>Test for exactly what your program needs, from 1 to 23 drugs and alcohol. Flex Testing removes any drug from a stocked panel, and omitted drugs are not recorded or reported.</span>
          </div>
          <Link href="/get-a-quote?kit=Custom%20panel" className="btn btn-primary">Build a custom panel</Link>
        </div>
      </section>
      <KitShowcase kits={publishedKits} />
      <section className="section" style={{ paddingTop: 24 }}>
        <div className="wrap">
          <div className="legend-row" aria-label="Kit categories">
            <div className="card"><span className="tag">Workplace</span><p>Employment use only (EUO), for pre-employment, random, post-accident and return to duty.</p></div>
            <div className="card"><span className="tag diag">FDA/OTC</span><p>Over-the-counter and CLIA waived use, including workplace programs and at-home collection.</p></div>
            <div className="card"><span className="tag forensic">Forensic</span><p>For forensic programs. Every kit with EtG alcohol testing is forensic.</p></div>
          </div>
          <div id="compare" style={{ marginTop: 72, scrollMarginTop: 120 }}>
            <span className="eyebrow">Compare</span>
            <h2>Drugs and cutoffs by kit</h2>
            <p className="intro" style={{ marginBottom: 0 }}>
              The number is the screening cutoff in ng/mL: a strip reads non-negative at or above it, so a lower number is a more sensitive
              test. Oral fluid cutoffs are much lower than urine because drug levels in saliva are lower.
            </p>
            <KitMatrix kits={[...publishedKits].sort((a, b) => ["UA Series", "OR Series", "ORF Series"].indexOf(a.series) - ["UA Series", "OR Series", "ORF Series"].indexOf(b.series))} />
          </div>
          <div id="supplies" style={{ marginTop: 72, scrollMarginTop: 120 }}>
            <span className="eyebrow">Testing supplies</span>
            <h2>Alcohol screens and confirmation collection</h2>
            <p className="intro">Supplies that complete a testing program: a saliva alcohol screen, and the collection device that sends an oral fluid confirmation sample to the lab.</p>
            <div className="supply-grid">
              {SUPPLIES.map((s) => (
                <div key={s.slug} id={s.slug} className="card supply-card">
                  <div className="supply-media"><Image src={s.image} alt={s.alt} width={s.w} height={s.h} sizes="(max-width: 800px) 40vw, 200px" /></div>
                  <div>
                    <h3>{s.name}</h3>
                    <p className="fine" style={{ margin: "0 0 8px", textAlign: "left" }}>{s.sku === "QUANTISAL" ? "" : `${s.sku} · `}{s.pack}</p>
                    <p>{s.summary}</p>
                    <ul>{s.facts.map((f) => <li key={f}>{f}</li>)}</ul>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="note" style={{ marginTop: 32 }}>
            <strong style={{ flex: "none" }}>Which kit can I use?</strong>
            <span>
              Workplace programs use Workplace or FDA/OTC kits. Forensic kits, including every kit with EtG alcohol, are for forensic
              programs. Labb rapid screens are for non-regulated testing; Labb also offers lab-based testing for regulated (DOT) programs.
            </span>
          </div>
        </div>
      </section>
      <CtaBand />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "ItemList",
          itemListElement: publishedKits.map((k, i) => ({ "@type": "ListItem", position: i + 1, url: absoluteUrl(`/test-kits/${k.slug}`), name: k.name })),
        }}
      />
    </>
  );
}
