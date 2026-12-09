import Link from "next/link";
import type { Metadata } from "next";
import { Breadcrumbs, CtaBand } from "@/components/ui";
import { PageHero } from "@/components/PageHero";

export const metadata: Metadata = {
  title: "Clinic vs In-House Drug Testing: 8 Reasons to Test In-House",
  description:
    "Clinic vs in-house drug testing for company-policy (non-DOT) programs: 8 reasons in-house testing wins, from hiring faster and lower hiring costs to a legally defensible program where Labb is responsible for the result.",
  alternates: { canonical: "/in-house-vs-clinic" },
};

const reasons: { n: number; t: string; b: string }[] = [
  {
    n: 1,
    t: "Hire faster",
    b: "Waiting days on a clinic result is how good candidates end up working for someone else. In-house rapid results come back in minutes, so you can make the offer and put a new hire to work the same day, before a competitor calls them.",
  },
  {
    n: 2,
    t: "Reduce hiring costs",
    b: "Every candidate who walks while waiting on a test means paying to recruit, screen and interview all over again, and covering the empty seat with overtime in the meantime. Add clinic fees and the paid hours spent getting there. Testing in-house and hiring faster cuts those costs where they start.",
  },
  {
    n: 3,
    t: "Labb is responsible for the result, not you",
    b: "The usual worry with in-house testing is that your staff end up making the call, and you end up owning it. With Labb, your team collects the sample and Labb is responsible for the result. Your supervisors don't interpret anything.",
  },
  {
    n: 4,
    t: "A legally defensible program",
    b: "No program is beyond a challenge. What matters is having a defense when one comes. Labb gives you a documented program behind every result: chain of custody, the kit image, independent interpretation and MRO review, ready to show an insurer, an attorney or an unemployment hearing.",
  },
  {
    n: 5,
    t: "Independent interpretation and Third-party reviewed results",
    b: "The kit is captured on a phone or tablet and the result is interpreted by the digital reader, not by whoever is in the room. Then an MRO reviews every test, negative rapid tests included, and non-negatives go to the lab for confirmation before you act on anything.",
  },
  {
    n: 6,
    t: "Test the moment it matters",
    b: "After an accident or a reasonable-suspicion call, every hour spent driving to a clinic is an hour the test can't account for. In-house, the test happens on the spot, while it still means something.",
  },
  {
    n: 7,
    t: "Save time",
    b: "A five-minute test at a clinic costs half a shift: the drive, the waiting room, the drive back. In-house, your people test where they already are and are back to work in minutes.",
  },
  {
    n: 8,
    t: "Your schedule, not the clinic's hours",
    b: "Nights, weekends, early starts and random selections happen when you need them, not when the clinic is open and has room.",
  },
];

export default function InHouseVsClinic() {
  return (
    <>
      <PageHero
        eyebrow="Clinic vs in-house drug testing"
        title={<>8 reasons in-house testing beats the clinic</>}
        lede="For the testing you run under your own company policy, you decide where it happens. Here is why more employers are bringing it in-house, without giving up the oversight a clinic provides."
        primary={{ href: "#reasons", label: "See the 8 reasons" }}
        secondary={{ href: "/schedule", label: "Book a 30-minute call" }}
      />
      <Breadcrumbs items={[{ name: "Employers", href: "/employers" }, { name: "Clinic vs in-house", href: "/in-house-vs-clinic" }]} />

      <section className="section" id="reasons" style={{ paddingTop: 32 }}>
        <div className="wrap grid g2">
          {reasons.map((r) => (
            <div key={r.n} id={`reason-${r.n}`} className="card top" style={{ scrollMarginTop: 96 }}>
              <span className="eyebrow">Reason #{r.n}</span>
              <h2 style={{ fontSize: "1.4rem" }}>{r.t}</h2>
              <p>{r.b}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section soft">
        <div className="wrap">
          <span className="eyebrow">Side by side</span>
          <h2>Clinic vs in-house with Labb</h2>
          <div className="compare-wrap">
            <table className="compare">
              <thead>
                <tr>
                  <th scope="col"><span className="visually-hidden">Question</span></th>
                  <th scope="col">Clinic</th>
                  <th scope="col" className="hl">In-house with Labb</th>
                </tr>
              </thead>
              <tbody>
                <tr><th scope="row">Time away from work</th><td>Often half a shift</td><td className="hl">Minutes</td></tr>
                <tr><th scope="row">Time to a hiring decision</th><td>Same day to several days</td><td className="hl">Minutes</td></tr>
                <tr><th scope="row">Post-accident timing</th><td>After the drive and the wait</td><td className="hl">On the spot</td></tr>
                <tr><th scope="row">Who interprets the result</th><td>The collector, by eye</td><td className="hl">Independent interpretation by the digital reader</td></tr>
                <tr><th scope="row">MRO review of negative rapid tests</th><td>Rarely</td><td className="hl">Every test</td></tr>
                <tr><th scope="row">Image of the kit kept</th><td>Usually not</td><td className="hl">Every test</td></tr>
                <tr><th scope="row">Hours</th><td>The clinic&apos;s</td><td className="hl">Yours</td></tr>
                <tr><th scope="row">Who is responsible for the result</th><td>The clinic</td><td className="hl">Labb, not your staff</td></tr>
              </tbody>
            </table>
          </div>
          <p className="fine" style={{ marginTop: 14, textAlign: "left" }}>
            These reasons apply to company-policy (non-DOT) testing. Keep DOT-regulated testing where federal rules require it. Labb also offers
            lab-based testing, so regulated and non-regulated employees can run through one program.
          </p>
          <p style={{ marginTop: 18 }}>
            <Link href="/employers/in-house" className="btn btn-primary">How in-house testing works</Link>{" "}
            <Link href="/labb-station" className="btn btn-outline">See Labb Station</Link>
          </p>
        </div>
      </section>
      <CtaBand
        title="See what in-house testing looks like for your locations."
        body="30 minutes: how fast you could hire, what it saves in hiring costs, and how Labb stands behind every result."
        topic="In-house vs clinic"
        segment="employer"
        products={["Labb Station", "Test kits"]}
        secondary={{ href: "/schedule", label: "Book a 30-minute call" }}
      />
    </>
  );
}
