import Link from "next/link";
import { guidebooksFor, type Source } from "@/lib/ask";

// After an Ask an Expert answer that came from a guidebook: recommend that guidebook.
export function AskGuidebooks({ sources }: { sources: Source[] | null | undefined }) {
  const books = guidebooksFor(sources);
  if (!books.length) return null;
  return (
    <div className="ask-gb">
      {books.map((g) => (
        <div key={g.slug} className="ask-gb-card">
          <span className="ask-gb-kicker">Recommended guidebook</span>
          <strong>{g.title}</strong>
          <p>{g.lede} This answer came from it. Free from Labb.</p>
          <Link href={g.url} className="btn btn-primary btn-sm">Get the guidebook</Link>
        </div>
      ))}
    </div>
  );
}
