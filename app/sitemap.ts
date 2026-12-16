import { drugProfiles } from "@/lib/drugProfiles";
import type { MetadataRoute } from "next";
import { listArticles } from "@/lib/articles";
import { industries } from "@/lib/industries";
import { publishedKits } from "@/lib/kits";
import { resources } from "@/lib/resources";
import { chapterHref, publishedChapters } from "@/lib/guidebookText";
import { absoluteUrl } from "@/lib/site";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const articles = await listArticles();
  const answers = await sql()<{ slug: string; updated_at: Date }[]>`
    select slug, updated_at from ask_questions where status = 'approved' and published and slug is not null order by updated_at desc limit 5000`.catch(() => []);
  const now = new Date();
  const page = (path: string, priority: number, changeFrequency: "weekly" | "monthly" | "yearly" = "monthly") => ({
    url: absoluteUrl(path),
    lastModified: now,
    changeFrequency,
    priority,
  });
  return [
    page("/", 1, "weekly"),
    page("/ask", 0.8, "weekly"),
    page("/faq", 0.8),
    ...answers.map((a) => ({ url: absoluteUrl(`/ask/${a.slug}`), lastModified: new Date(a.updated_at), changeFrequency: "monthly" as const, priority: 0.6 })),
    page("/platforms", 0.9),
    page("/labb-station", 0.9),
    page("/labbhr", 0.9),
    page("/labbpo", 0.9),
    page("/corrections", 0.9),
    page("/testing-professionals", 0.9),
    page("/collection-sites", 0.9),
    page("/labb-premier-partner-program", 0.9),
    page("/employers", 0.9),
    page("/employers/in-house", 0.8),
    page("/employers/clinic", 0.8),
    page("/in-house-vs-clinic", 0.8),
    page("/laboratories", 0.8),
    page("/tpas", 0.8),
    page("/treatment-recovery", 0.8),
    page("/drug-testing-businesses", 0.8),
    page("/one", 0.7),
    page("/compare", 0.7),
    page("/find-your-platform", 0.8),
    page("/get-a-quote", 0.9),
    page("/quick-test", 0.9),
    page("/oral-fluid-drug-testing", 0.9),
    page("/urine-drug-testing", 0.9),
    page("/test-kits", 0.9),
    page("/test-kits/oral-etest", 0.9),
    page("/test-kits/urine-etest", 0.9),
    page("/test-kits/oraflo", 0.9),
    page("/labbmd", 0.8),
    ...publishedKits.map((k) => page(`/test-kits/${k.slug}`, 0.8)),
    ...drugProfiles.map((d) => page(`/drugs/${d.slug}`, 0.6)),
    ...industries.map((i) => page(`/industries/${i.slug}`, 0.8)),
    page("/channel-partner-program", 0.8),
    page("/channel-partner-program/program-details", 0.7),
    page("/channel-partner-program/get-started", 0.7),
    page("/training", 0.8),
    page("/drugs", 0.7),
    page("/background-checks", 0.8),
    ...resources.map((r) => page(`/resources/${r.slug}`, 0.8)),
    ...publishedChapters().map((c) => page(chapterHref(c.book, c.slug), 0.7)),
    page("/guidebooks", 0.8),
    page("/certifications", 0.6),
    page("/news", 0.6, "weekly"),
    ...articles.map((a) => ({ url: absoluteUrl(`/news/${a.slug}`), lastModified: new Date(a.publishedAt), changeFrequency: "yearly" as const, priority: 0.5 })),
    page("/contact", 0.5, "yearly"),
    page("/privacy", 0.2, "yearly"),
    page("/terms", 0.2, "yearly"),
    page("/terms/labbhr", 0.2, "yearly"),
  ];
}
