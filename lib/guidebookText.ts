import employers from "@/content/guidebooks/employers-guidebook.json";
import construction from "@/content/guidebooks/construction-screening-guidebook.json";
import manufacturing from "@/content/guidebooks/manufacturing-screening-guidebook.json";
import logistics from "@/content/guidebooks/logistics-screening-guidebook.json";
import healthcare from "@/content/guidebooks/healthcare-screening-guidebook.json";
import hospitality from "@/content/guidebooks/hospitality-screening-guidebook.json";
import cost from "@/content/guidebooks/drug-testing-cost-guidebook.json";

// Guidebook chapters published as web pages (/resources/<guidebook>/<chapter>), built from the PDFs by
// scripts/guidebooks/extract.py. Review questions, exercises, answer keys and templates stay in the PDF.
// A chapter that repeats one already published (industry editions) carries same_as and links to that page.
export type GbChapter = { n: number; title: string; slug: string; html?: string; same_as?: { book: string; chapter: string; title: string } };
type Book = { slug: string; source: string; chapters: GbChapter[] };

const BOOKS: Book[] = [employers, construction, manufacturing, logistics, healthcare, hospitality, cost] as Book[];

export const bookText = (slug: string) => BOOKS.find((b) => b.slug === slug);
export const chapterHref = (book: string, chapter: string) => `/resources/${book}/${chapter}`;
// Where a chapter lives on the site: its own page, or the page of the chapter it repeats.
export const chapterLink = (book: string, c: GbChapter) => (c.same_as ? chapterHref(c.same_as.book, c.same_as.chapter) : chapterHref(book, c.slug));

export function publishedChapters() {
  return BOOKS.flatMap((b) => b.chapters.filter((c) => c.html).map((c) => ({ book: b.slug, ...c })));
}
export function findChapter(book: string, chapter: string) {
  const b = bookText(book);
  if (!b) return null;
  const pub = b.chapters.filter((c) => c.html);
  const i = pub.findIndex((c) => c.slug === chapter);
  if (i < 0) return null;
  return { book: b, chapter: pub[i], prev: pub[i - 1] ?? null, next: pub[i + 1] ?? null, all: b.chapters };
}
// First paragraph as plain text, for the meta description.
export function chapterSummary(html: string, max = 155) {
  const p = (html.match(/<p>(.*?)<\/p>/s)?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  return p.length > max ? p.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : p;
}
export const wordCount = (html: string) => html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;
