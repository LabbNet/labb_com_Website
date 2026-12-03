import Image from "next/image";
import { AskBanner } from "@/components/AskBanner";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Breadcrumbs, Checks, CtaBand, JsonLd } from "@/components/ui";
import { LeadForm } from "@/components/LeadForm";
import { getResource, resources } from "@/lib/resources";
import Link from "next/link";
import { bookText, chapterLink } from "@/lib/guidebookText";
import { absoluteUrl, founderLd, site } from "@/lib/site";

export function generateStaticParams() {
  return resources.map((r) => ({ slug: r.slug }));
}
export const dynamicParams = false;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const r = getResource((await params).slug);
  if (!r) return {};
  return {
    title: `Free ${r.shortTitle}`,
    description: r.metaDescription,
    alternates: { canonical: `/resources/${r.slug}` },
    openGraph: { images: [{ url: r.cover }] },
  };
}

export default async function ResourcePage({ params }: { params: Promise<{ slug: string }> }) {
  const r = getResource((await params).slug);
  if (!r) notFound();
  const text = bookText(r.slug);
  return (
    <>
      <Breadcrumbs items={[{ name: "Training", href: "/training" }, { name: r.shortTitle, href: `/resources/${r.slug}` }]} />
      <section className="hero form-hero">
        <div className="wrap">
          <div>
            <span className="eyebrow">{r.eyebrow}</span>
            <h1>{r.h1}</h1>
            <p className="lede">{r.lede}</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 28, alignItems: "center", marginTop: 12 }}>
              <Image src={r.cover} alt={`${r.title} cover`} width={r.coverW} height={r.coverH} priority style={{ width: 220, flex: "none" }} />
              <Checks items={r.facts} />
            </div>
          </div>
          <div className="hero-card" id="get">
            <LeadForm variant="handbook" resource={r.slug} industry={r.formIndustry ?? (r.industry ? r.industry[0].toUpperCase() + r.industry.slice(1) : undefined)} title="Get the free guidebook" subtitle="Fill out the form and your download link appears right away." submitLabel="Download Guidebook" />
          </div>
        </div>
      </section>
      <AskBanner />

      <section className="section">
        <div className="wrap">
          <span className="eyebrow">What&apos;s inside</span>
          <h2>Everything you need to run screening on your own schedule</h2>
          <ol className="grid g3" style={{ listStyle: "none", padding: 0, marginTop: 28 }}>
            {r.chapters.map((c, i) => (
              <li key={c.title} className="card top">
                <span className="eyebrow" style={{ marginBottom: 8 }}>Chapter {i + 1}</span>
                <h3>{c.title}</h3>
                <p>{c.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {text && (
        <section className="section" id="read" style={{ paddingTop: 0 }}>
          <div className="wrap">
            <span className="eyebrow">Read it online</span>
            <h2>Every chapter, free on labb.com</h2>
            <p style={{ maxWidth: 760 }}>Read the chapters here, or download the complete guidebook with the policy and form templates and get update alerts.</p>
            <ol className="gb-chapters">
              {text.chapters.map((c) => (
                <li key={c.n}><Link href={chapterLink(r.slug, c)}><span>Chapter {c.n}</span>{c.title}{c.same_as && c.same_as.book !== r.slug ? <em> (shared with the {c.same_as.book === "employers-guidebook" ? "Employers Guidebook" : "series"})</em> : null}</Link></li>
              ))}
            </ol>
          </div>
        </section>
      )}

      <section className="section soft">
        <div className="wrap">
          <span className="eyebrow">Who it&apos;s for</span>
          <h2>Written for the people who keep work moving</h2>
          <div className="grid g3" style={{ marginTop: 28 }}>
            {r.audience.map((a) => (
              <div key={a.title} className="card">
                <h3>{a.title}</h3>
                <p>{a.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
      <CtaBand />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "Book",
          name: r.title,
          bookFormat: "https://schema.org/EBook",
          publisher: { "@id": `${site.url}/#org` },
          author: founderLd,
          url: absoluteUrl(`/resources/${r.slug}`),
          image: absoluteUrl(r.cover),
          isAccessibleForFree: true,
        }}
      />
    </>
  );
}
