import Image from "next/image";
import { AskBanner } from "@/components/AskBanner";
import Link from "next/link";
import type { Metadata } from "next";
import { Breadcrumbs, Faq, JsonLd, CtaBand } from "@/components/ui";
import { GraphicSlot } from "@/components/visual/GraphicSlot";
import { RevealTiles } from "@/components/visual/Reveal";
import { KitShelf } from "@/components/visual/KitShelf";
import { ConnectButton } from "@/components/visual/ConnectDrawer";
import { shelfKits } from "@/lib/kits";
import { site , absoluteUrl , patentLd } from "@/lib/site";

export const metadata: Metadata = {
  title: "Labb Station: Digital Rapid Drug Test Reader App",
  description:
    "Labb Station turns a phone or tablet into a patented rapid drug test reader: an objective, documented result in minutes, with Flex Testing custom panels and one-button send to lab.",
  alternates: { canonical: "/labb-station" },
};

const story = [
  { title: "Scan the ID", body: "Scan the donor's driver's license. The app fills in the paperwork or finds the existing order.", g: "scan-1-id" },
  { title: "Collect and set it down", body: "Collect the sample and place the kit on a table or desk.", g: "scan-2-place" },
  { title: "Capture the kit", body: "Take one picture of the kit in the app.", g: "scan-3-capture" },
  { title: "Get the result", body: "An objective read, saved with the image and time.", g: "scan-4-result" },
  { title: "Send to lab", body: "Need confirmation? One button.", g: "scan-5-send" },
];

const features = [
  { title: "Objective read", g: "objective", body: "Every device is read against the same criteria for every donor, with the image on file." },
  { title: "True Privacy", g: "privacy", body: "Drug names are masked on OraFlo devices and decoded privately, so coworkers never see them." },
  { title: "Flex Testing", g: "flex", body: "Remove any drug from a 23 panel cup to build a custom panel. One cup covers about 8.4 million combinations." },
  { title: "Send to lab", g: "send-to-lab", body: "Confirmation is one button, with an electronic chain of custody for rapid and non-regulated lab tests." },
  { title: "Guided steps", g: "guided", body: "Every user tests the same way, step by step, which stops common mistakes." },
  { title: "Your own phone", g: "own-phone", body: "Read on the phones or tablets you already have. No analyzer to buy." },
];

const faqs = [
  { q: "What devices does Labb Station read?", a: "Labb Station reads Labb Urine eTest cups and Oral eTest and OraFlo oral fluid devices." },
  { q: "Do we need to buy hardware?", a: "No. Most teams read with the phones or tablets they already have. Devices used for results should be secured with a compliant mobile device management (MDM) system." },
  { q: "Who can get a Labb Station account?", a: "Accounts are open to professional drug testing facilities, clinics, occupational health providers and in-house programs running at least 25 tests a month." },
  { q: "How is Labb Station different from LabbHR?", a: "Labb Station runs the test. LabbHR runs the business: it includes everything in Labb Station and adds sales, marketing, contracting and accounting, background checks and access to One by Labb." },
];

export default function LabbStationPage() {
  return (
    <>
      <section className="hero-v2">
        <div className="wrap">
          <div>
            <span className="eyebrow">Labb Station · {site.patent}</span>
            <h1>Read every rapid test objectively.</h1>
            <p className="lede">A phone, an app and a patented reader. Every collection documented.</p>
            <div className="btn-row">
              <ConnectButton className="btn btn-primary btn-lg" topic="Labb Station consultation" products={["Labb Station"]} label="Request a consultation" title="Request a Labb Station consultation" />
              <a href="#how" className="btn btn-outline btn-lg">See how it works</a>
            </div>
            <div style={{ display: "flex", gap: 12, marginTop: 24, alignItems: "center", flexWrap: "wrap" }}>
              <Image src="/brand/app-store.png" alt="Labb Station on the App Store" width={941} height={309} style={{ height: 38, width: "auto" }} />
              <Image src="/brand/google-play.png" alt="Labb Station on Google Play" width={941} height={309} style={{ height: 38, width: "auto" }} />
            </div>
          </div>
          <GraphicSlot src="/graphics/home/labb-app-scanning-urine-drug-test-cup.webp" alt="A hand holding a phone running Labb Station, scanning the test lines on a UA:06B eTest Cup" label="Hero" w={1600} h={1200} priority />
        </div>
      </section>
      <AskBanner />
      <Breadcrumbs items={[{ name: "Platforms", href: "/platforms" }, { name: "Labb Station", href: "/labb-station" }]} />

      <section className="band light" id="how">
        <div className="wrap">
          <div className="band-head">
            <h2>How it works.</h2>
            <p className="lede-sm">Five steps on any phone or tablet.</p>
          </div>
          <div className="split station-steps">
            <GraphicSlot src="/graphics/home/labb-mobile-app-drug-test-screens.webp" alt="Three phone screens from the Labb app: selecting an organization, choosing a UA:13A test kit, and the donor signature step" label="App screens" w={1600} h={1200} />
            <ol className="step-list">
              {story.map((s, n) => (
                <li key={s.g}><span className="step-no">{n + 1}</span><div><strong>{s.title}</strong><p>{s.body}</p></div></li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="band dark">
        <div className="wrap split" style={{ alignItems: "center" }}>
          <div>
            <h2>Same test. Two very different reads.</h2>
            <p className="lede-sm">Anyone reading by eye is exposed to bias. Labb Station reads only the device.</p>
          </div>
          <GraphicSlot src="/graphics/home/labb-station-tablet-reading-urine-drug-test-cup.webp" alt="A Labb testing station with a tablet and a UA:16C eTest Cup showing test and control lines" label="Labb Station reading a cup" w={800} h={600} className="photo" />
        </div>
      </section>

      <section className="band">
        <div className="wrap">
          <div className="band-head">
            <h2>What you get.</h2>
            <p className="lede-sm">Tap a plus for the details.</p>
          </div>
          <RevealTiles
            cols={3}
            products={["Labb Station"]}
            items={features.map((f) => ({
              title: f.title,
              graphic: <GraphicSlot src={`/graphics/station/feature-${f.g}.webp`} alt={f.title} label={f.title} w={800} h={600} sizes="320px" />,
              body: f.body,
              topic: `Labb Station: ${f.title}`,
              cta: "Request a consultation",
            }))}
          />
        </div>
      </section>

      <section className="band light">
        <div className="wrap">
          <div className="band-head">
            <h2>Reads every Labb kit.</h2>
            <p className="lede-sm">Tap a kit for the panel.</p>
          </div>
          <KitShelf kits={shelfKits()} />
        </div>
      </section>

      <section className="band">
        <div className="wrap" style={{ maxWidth: 860 }}>
          <h2>Questions</h2>
          <Faq items={faqs} />
          <p style={{ marginTop: 24 }}><Link href="/compare">Compare Labb Station and LabbHR</Link></p>
        </div>
      </section>

      <CtaBand products={["Labb Station"]} topic="Labb Station program and support" secondary={{ href: "/get-a-quote", label: "Get a quote" }} />

      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": ["SoftwareApplication", "Product"],
          name: "Labb Station",
          url: absoluteUrl("/labb-station"),
          brand: { "@type": "Brand", name: "Labb" },
          manufacturer: { "@id": `${site.url}/#org` },
          additionalProperty: [patentLd],
          applicationCategory: "BusinessApplication",
          operatingSystem: "iOS, Android",
          publisher: { "@id": `${site.url}/#org` },
          description: "Digital rapid drug test reader app for phones and tablets.",
        }}
      />
    </>
  );
}
