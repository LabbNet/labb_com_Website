import Link from "next/link";
import type { Metadata } from "next";
import { Breadcrumbs, JsonLd } from "@/components/ui";
import { PageHero } from "@/components/PageHero";
import { FAQ_SECTIONS, faqHtml, faqText, listFaqs } from "@/lib/faqs";

export const metadata: Metadata = {
  title: "Labb FAQ: Drug Testing Software, Test Kits, Training and Quick Test",
  description: "Answers to common questions about Labb: Labb Station, LabbHR and LabbPO, digital rapid test kits, lab confirmation, training and certification, Quick Test, the Channel Partner Program and Ask Labb.",
  alternates: { canonical: "/faq" },
};
export const dynamic = "force-dynamic";

export default async function FaqPage() {
  const rows = await listFaqs();
  const groups = FAQ_SECTIONS.map(([key, label]) => ({ key, label, items: rows.filter((r) => r.section === key) })).filter((g) => g.items.length);
  return (
    <>
      <PageHero
        eyebrow="FAQ"
        title="Questions about Labb, answered"
        lede={<>Software, test kits, lab confirmation, training, Quick Test and the Channel Partner Program. Can&apos;t find yours? <Link href="/ask">Ask Labb</Link>.</>}
        primary={{ href: "/ask", label: "Ask Labb a question" }}
        secondary={{ href: "/get-a-quote", label: "Get a quote" }}
      />
      <Breadcrumbs items={[{ name: "FAQ", href: "/faq" }]} />
      <section className="section" style={{ paddingTop: 24 }}>
        <div className="wrap faq-page">
          <nav className="faq-toc" aria-label="FAQ sections">
            {groups.map((g) => <a key={g.key} href={`#${g.key}`}>{g.label}</a>)}
          </nav>
          <div>
            {groups.map((g) => (
              <div key={g.key} id={g.key} className="faq-group">
                <h2>{g.label}</h2>
                <div className="faq">
                  {g.items.map((f) => (
                    <details key={f.id} id={`q${f.id}`}>
                      <summary>{f.question}</summary>
                      <div className="faq-a" dangerouslySetInnerHTML={{ __html: faqHtml(f.answer) }} />
                    </details>
                  ))}
                </div>
              </div>
            ))}
            <div className="note" style={{ marginTop: 40 }}>
              <strong style={{ flex: "none" }}>Still have a question?</strong>
              <span><Link href="/ask">Ask Labb</Link> for a free answer from the Labb guidebooks, or call (877) 868-9967.</span>
            </div>
          </div>
        </div>
      </section>
      <JsonLd data={{ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: rows.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: faqText(f.answer) } })) }} />
    </>
  );
}
