import Link from "next/link";

// Shown near the top of every clinic page: sends new and soon-to-open clinics to the Labb Partner Program page.
export function LppBanner() {
  return (
    <section className="lpp-banner-band" aria-label="Labb Partner Program">
      <div className="wrap">
        <Link href="/labb-partner-program" className="lpp-banner">
          <span className="lpp-banner-tag">New</span>
          <span className="lpp-banner-text">
            <strong>Are you a new clinic or getting ready to open soon?</strong>
            <span>Learn about the all new Labb Partner Program for independent clinics. No royalties. No territories.</span>
          </span>
          <span className="lpp-banner-go">Learn more →</span>
        </Link>
      </div>
    </section>
  );
}
