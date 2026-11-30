import Image from "next/image";
import { AskBanner } from "@/components/AskBanner";
import type { Metadata } from "next";
import { Breadcrumbs, Faq } from "@/components/ui";
import { QuickTestForm } from "@/components/QuickTestForm";
import { GraphicSlot } from "@/components/visual/GraphicSlot";
import { RevealTiles } from "@/components/visual/Reveal";
import { quickTestCheckoutReady } from "@/lib/commerce";
import { money, lowestKitCents } from "@/lib/quickTest";
import { getQtPricing } from "@/lib/qtPricing";

export const metadata: Metadata = {
  title: "Quick Test: Order a Drug Test at Home or at a Clinic",
  description:
    "Order a drug test online. Test at home with a Labb proctor by video, or at a clinic near you. Same price either way, with the report sent to you.",
  alternates: { canonical: "/quick-test" },
};

export const dynamic = "force-dynamic"; // checkout availability depends on runtime settings

const faqs = [
  { q: "What does it cost?", a: "Three parts: the price of the test kit for the drugs you choose, shipping (overnight, second day or ground), and a proctoring fee at home or a collection fee at a clinic (observed or non-observed, same price either way). You see the full price before you pay." },
  { q: "Is the price the same at home and at a clinic?", a: "Yes. The price depends on the drugs you choose and whether the test is observed, not where you test." },
  { q: "Can I choose which drugs to test for?", a: "Yes. Pick a standard or expanded panel, or build a custom panel drug by drug. The price updates as you add drugs." },
  { q: "What is the difference between observed and non-observed?", a: "At home, an observed test means a Labb proctor watches the collection by video. Non-observed tests are completed on your own, with the proctor guiding the steps." },
  { q: "Who receives the report?", a: "It depends on the reason for the test and the drugs tested. Labb confirms who can receive your report before your test is sent." },
  { q: "How fast will I get my test?", a: "You choose overnight, second day or ground shipping at checkout. At home, Labb ships the kit to you. At a clinic, Labb sends the rapid test to the clinic and emails you where to go." },
];

export default async function QuickTest() {
  const ready = quickTestCheckoutReady();
  const pricing = await getQtPricing();
  const from = money(lowestKitCents(pricing) + Math.min(pricing.shippingCents, pricing.shipping2DayCents, pricing.shippingGroundCents) + pricing.proctorNonObservedCents);
  return (
    <>
      <section className="hero-v2">
        <div className="wrap">
          <div>
            <span className="eyebrow">Quick Test · For individuals</span>
            <h1>Order a drug test. At home or at a clinic.</h1>
            <p className="lede">From {from}, same price at home or at a clinic. Choose your drugs, and your results come to you.</p>
            <div className="btn-row">
              <a href="#order" className="btn btn-primary btn-lg">Order now</a>
              <a href="#options" className="btn btn-outline btn-lg">How it works</a>
            </div>
          </div>
          <Image src="/img/labb-rapid-drug-test-kits-urine-oral-fluid.webp" alt="Labb rapid drug test kits: UA Series urine cups and OR Series oral fluid devices with the Labb app on a phone" width={1200} height={740} priority sizes="(max-width: 900px) 92vw, 560px" className="qt-hero-img" />
        </div>
      </section>
      <AskBanner />
      <Breadcrumbs items={[{ name: "Quick Test", href: "/quick-test" }]} />

      <section className="band light" id="options">
        <div className="wrap">
          <div className="band-head">
            <h2>Two ways to test.</h2>
            <p className="lede-sm">Pick what works for you. Tap a plus for the steps.</p>
          </div>
          <RevealTiles
            cols={2}
            segment="individual"
            items={[
              {
                title: "At home",
                graphic: <GraphicSlot src="/graphics/quick-test/at-home-video-proctored-drug-test.webp" alt="A proctor in a lab coat on a video call on a computer monitor with a webcam, for an at-home video proctored drug test" label="At home: video proctored test" w={1200} h={976} sizes="520px" />,
                body: "Order online. We ship the kit to you overnight, second day or ground. A Labb proctor runs the test with you by video, observed or non-observed. Your report comes to you.",
                topic: "Quick Test at home",
                cta: "Questions? Ask us",
              },
              {
                title: "At a clinic",
                graphic: <GraphicSlot src="/graphics/quick-test/clinic-rapid-drug-test-labb-station-stand.webp" alt="A phone running Labb Station on a stand beside a UA:06B urine drug test cup, as used at a clinic" label="At a clinic: rapid test" w={1200} h={976} sizes="520px" />,
                body: "Order online. We send the rapid test to a clinic near you and email you where to go. The clinic collects and Labb reads the result. Your report comes to you.",
                topic: "Quick Test at a clinic",
                cta: "Questions? Ask us",
              },
            ]}
          />
        </div>
      </section>

      <section className="band" id="order">
        <div className="wrap split" style={{ alignItems: "start" }}>
          <div>
            <h2>Before you order</h2>
            <Faq items={faqs} />
          </div>
          <div className="hero-card">
            <QuickTestForm checkout={ready} pricing={pricing} />
          </div>
        </div>
      </section>
    </>
  );
}
