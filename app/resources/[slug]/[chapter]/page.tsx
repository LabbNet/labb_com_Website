import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { AskBanner } from "@/components/AskBanner";
import { Breadcrumbs, JsonLd } from "@/components/ui";
import { LeadForm } from "@/components/LeadForm";
import { chapterHref, chapterLink, chapterSummary, findChapter, publishedChapters, wordCount } from "@/lib/guidebookText";
import { getResource } from "@/lib/resources";
import { absoluteUrl, site } from "@/lib/site";

export function generateStaticParams() {
  return publishedChapters().map((c) => ({ slug: c.book, chapter: c.slug }));
}
export const dynamicParams = false;

export async function generateMetadata({ params }: { params: Promise<{ slug: string; chapter: string }> }): Promise<Metadata> {
  const { slug, chapter } = await params;
  const f = findChapter(slug, chapter);
  const r = getResource(slug);
  if (!f || !r) return {};
  return {
    title: `${f.chapter.title} | ${r.shortTitle}`,
    description: chapterSummary(f.chapter.html!),
    alternates: { canonical: chapterHref(slug, chapter) },
    openGraph: { type: "article", images: [{ url: r.cover }] },
  };
}

export default async function ChapterPage({ params }: { params: Promise<{ slug: string; chapter: string }> }) {
  const { slug, chapter } = await params;
  const f = findChapter(slug, chapter);
  const r = getResource(slug);
  if (!f || !r) notFound();
  const c = f.chapter;
  const industry = r.formIndustry ?? (r.industry ? r.industry[0].toUpperCase() + r.industry.slice(1) : undefined);
  const form = (id: string, title: string) => (
    <LeadForm variant="handbook" resource={r.slug} industry={industry} title={title} subtitle="The full guidebook with every chapter, the policy and form templates and update alerts. Your download link appears right away." submitLabel="Download Guidebook" key={id} />
  );
  return (
    <>
      <Breadcrumbs items={[{ name: "Training", href: "/training" }, { name: r.shortTitle, href: `/resources/${r.slug}` }, { name: c.title, href: chapterHref(slug, chapter) }]} />
      <section className="section gb-wrap" style={{ paddingTop: 20 }}>
        <div className="wrap gb-grid">
          <article className="gb-article">
            <span className="eyebrow">{r.shortTitle} · Chapter {c.n}</span>
            <h1>{c.title}</h1>
            <p className="gb-meta">{Math.max(1, Math.round(wordCount(c.html!) / 230))} minute read · From the free <Link href={`/resources/${r.slug}`}>{r.shortTitle}</Link> by Labb</p>
            <div className="gb-body" dangerouslySetInnerHTML={{ __html: c.html! }} />
            <p className="gb-disclaimer">This chapter is general information for company (non-DOT) programs, not legal advice. Laws change and vary by state; check with your attorney before you act.</p>
            <nav className="gb-pager" aria-label="Chapters">
              {f.prev ? <Link href={chapterHref(slug, f.prev.slug)}><span>Previous chapter</span>{f.prev.title}</Link> : <span />}
              {f.next ? <Link href={chapterHref(slug, f.next.slug)} className="next"><span>Next chapter</span>{f.next.title}</Link> : <Link href={`/resources/${r.slug}`} className="next"><span>Back to</span>{r.shortTitle}</Link>}
            </nav>
            <div className="card gb-endform">{form("end", "Get the complete guidebook")}</div>
          </article>
          <aside className="gb-side">
            <div className="card gb-sidecard">
              <Image src={r.cover} alt={`${r.title} cover`} width={r.coverW} height={r.coverH} style={{ width: 120, height: "auto" }} />
              {form("side", "Download the full guidebook")}
            </div>
            <nav className="gb-toc" aria-label="In this guidebook">
              <p className="gb-toc-title">In this guidebook</p>
              <ol>
                {f.all.map((x) => (
                  <li key={x.n} className={x.slug === c.slug && !x.same_as ? "on" : ""}>
                    <Link href={chapterLink(slug, x)}>{x.n}. {x.title}</Link>
                  </li>
                ))}
              </ol>
            </nav>
          </aside>
        </div>
      </section>
      <AskBanner />
      <JsonLd
        data={[
          {
            "@context": "https://schema.org",
            "@type": "Article",
            headline: c.title,
            description: chapterSummary(c.html!),
            url: absoluteUrl(chapterHref(slug, chapter)),
            image: absoluteUrl(r.cover),
            author: { "@id": `${site.url}/#org` },
            publisher: { "@id": `${site.url}/#org` },
            isPartOf: { "@type": "Book", name: r.title, url: absoluteUrl(`/resources/${r.slug}`) },
            isAccessibleForFree: true,
            wordCount: wordCount(c.html!),
          },
        ]}
      />
    </>
  );
}
