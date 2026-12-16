import Link from "next/link";

// Shown near the top of every clinic page: sends new and soon-to-open clinics to the Labb Premier Partner Program page.
export function LppBanner() {
  return (
    <section className="lpp-banner-band" aria-label="Labb Premier Partner Program">
      <div className="wrap">
        <Link href="/labb-premier-partner-program" className="lpp-banner">
          <span className="lpp-banner-tag">New</span>
          <span className="lpp-banner-text">
            <strong>Are you opening a new clinic, or are you recently new?</strong>
            <span>See how Labb helps independent clinics open with customers on day one. No royalties. No territories.</span>
          </span>
          <span className="lpp-banner-go">See how it works →</span>
        </Link>
      </div>
    </section>
  );
}
