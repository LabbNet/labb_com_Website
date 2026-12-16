import Link from "next/link";
import { LppBanner } from "@/components/LppBanner";
import { AskBanner } from "@/components/AskBanner";
import type { Metadata } from "next";
import { Breadcrumbs, CtaBand } from "@/components/ui";
import { GraphicSlot } from "@/components/visual/GraphicSlot";

export const metadata: Metadata = {
  title: "Drug Testing Technology for Clinics, TPAs and Laboratories",
  description: "Labb technology, test kits and support for drug testing professionals: clinics and collection sites, TPAs and laboratories, plus corrections and treatment programs.",
  alternates: { canonical: "/testing-professionals" },
};

const doors = [
  { href: "/collection-sites", g: "collection-sites", eyebrow: "Clinics and collection sites", title: "Every result documented. More clients served.", body: "Objective reads, custom panels from one kit, and the tools to grow." },
  { href: "/tpas", g: "tpas", eyebrow: "TPAs", title: "Sell, contract, manage, and bill programs on one platform.", body: "Background checks built in, clinics and labs connected." },
  { href: "/laboratories", g: "laboratories", eyebrow: "Laboratories", title: "Connect with the sites that send you specimens.", body: "A connected network and electronic custody from rapid sites." },
];

export default function TestingProfessionals() {
  return (
    <>
      <section className="hero-v2">
        <div className="wrap">
          <div>
            <span className="eyebrow">For testing professionals</span>
            <h1>Run your entire drug testing business.</h1>
            <p className="lede">Labb technology offers complete testing management along with contracting, invoicing, accounting, point of sale, eCommerce, web development, CRM and more.</p>
          </div>
          <GraphicSlot src="/graphics/pros/labb-station-tablet-etest-cups-oral-swabs-drug-testing.webp" alt="Labb Station tablet reading a UA:13A eTest Cup, with Labb UA Series urine cups and OR Series oral fluid swabs" label="Hero: Labb Station and test kits" w={1879} h={1304} priority />
        </div>
      </section>
      <AskBanner />
      <Breadcrumbs items={[{ name: "Testing professionals", href: "/testing-professionals" }]} />
      <LppBanner />
      <section className="band light">
        <div className="wrap">
          <div className="paths" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))" }}>
            {doors.map((d) => (
              <Link key={d.href} href={d.href} className="split-door">
                <GraphicSlot src={`/graphics/who/${d.g}.webp`} alt="" label={d.eyebrow} w={1000} h={600} sizes="400px" />
                <span className="eyebrow">{d.eyebrow}</span>
                <h3>{d.title}</h3>
                <p>{d.body}</p>
                <span className="go">Learn more →</span>
              </Link>
            ))}
          </div>
          <div className="split-more">
            <Link href="/corrections">Corrections programs</Link>
            <Link href="/treatment-recovery">Treatment and recovery programs</Link>
            <Link href="/channel-partner-program">Channel Partner Program</Link>
          </div>
        </div>
      </section>
      <CtaBand segment="collection-site" topic="Testing professional" />
    </>
  );
}
