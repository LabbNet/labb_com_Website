import Link from "next/link";
import type { Metadata } from "next";
import { Breadcrumbs, CtaBand } from "@/components/ui";
import { PageHero } from "@/components/PageHero";

export const metadata: Metadata = {
  title: "Clinic vs In-House Drug Testing: 10 Reasons to Test In-House",
  description:
    "Clinic vs in-house drug testing for company-policy (non-DOT) programs: 10 reasons in-house testing wins, from time and cost to Independent interpretation and Third-party reviewed results with MRO review on every test.",
  alternates: { canonical: "/in-house-vs-clinic" },
};

const reasons: { n: number; t: string; b: string }[] = [
  {
    n: 1,
    t: "Test the moment it matters",
    b: "After an accident or a reasonable-suspicion call, every hour spent driving to a clinic is an hour the test can't account for. In-house, the test happens on the spot, while it still means something.",
  },
  {
    n: 2,
    t: "Hire the same day",
    b: "A clinic result can take days, and good candidates take other offers while they wait. In-house rapid results come back in minutes, so a new hire can start the same day.",
  },
  {
    n: 3,
    t: "Independent interpretation",
    b: "At a clinic or in your office, the person holding the cup usually decides what the line means. With Labb, the kit is captured on a phone or tablet and the result is interpreted by the digital reader, not by whoever is in the room. Same standard on every test, and an image of every kit is saved with the result.",
  },
  {
    n: 4,
    t: "Third-party reviewed results",
    b: "Most programs only send non-negatives to a Medical Review Officer. With Labb, an MRO reviews every test, negative rapid tests included. Non-negatives are sent to the lab for confirmation and MRO review before you act on anything.",
  },
  {
    n: 5,
    t: "Save time",
    b: "A five-minute test at a clinic costs half a shift: the drive, the waiting room, the drive back. In-house, your people test where they already are, at shift change, and are back to work in minutes.",
  },
  {
    n: 6,
    t: "Lower total cost",
    b: "The clinic fee is only part of the bill. Add paid travel time, lost production and the shifts that go uncovered while people wait. In-house testing cuts most of that out.",
  },
  {
    n: 7,
    t: "Your schedule, not the clinic's hours",
    b: "Nights, weekends, early starts and random selections all happen when you need them, not when the clinic is open and has room.",
  },
  {
    n: 8,
    t: "Observed collection, every time",
    b: "Oral fluid tests are collected under direct observation and need no restroom, which makes substitution and tampering far harder. You can test in an office, a trailer or a break room.",
  },
  {
    n: 9,
    t: "A record of every test",
    b: "Each test is documented electronically with chain of custody, the result and the kit image attached. When an insurer, an attorney or an unemployment claim asks how a decision was made, you can show them in seconds.",
  },
  {
    n: 10,
    t: "One program at every location",
    b: "Clinics vary from town to town. In-house, every site follows the same guided steps and the same standard, and every result lands in one place you control.",
  },
];

export default function InHouseVsClinic() {
  return (
    <>
      <PageHero
        eyebrow="Clinic vs in-house drug testing"
        title={<>10 reasons in-house testing beats the clinic</>}
        lede="For the testing you run under your own company policy, you decide where it happens. Here is why more employers are bringing it in-house, without giving up the oversight a clinic provides."
        primary={{ href: "#reasons", label: "See the 10 reasons" }}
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
                <tr><th scope="row">Rapid result</th><td>Same day to several days</td><td className="hl">Minutes</td></tr>
                <tr><th scope="row">Post-accident timing</th><td>After the drive and the wait</td><td className="hl">On the spot</td></tr>
                <tr><th scope="row">Who interprets the result</th><td>The collector, by eye</td><td className="hl">Independent interpretation by the digital reader</td></tr>
                <tr><th scope="row">MRO review of negative rapid tests</th><td>Rarely</td><td className="hl">Every test</td></tr>
                <tr><th scope="row">Image of the kit kept</th><td>Usually not</td><td className="hl">Every test</td></tr>
                <tr><th scope="row">Hours</th><td>The clinic&apos;s</td><td className="hl">Yours</td></tr>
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
        body="30 minutes: how much time comes back, how Independent interpretation and Third-party reviewed results work, and what it costs per test compared with your clinic."
        topic="In-house vs clinic"
        segment="employer"
        products={["Labb Station", "Test kits"]}
        secondary={{ href: "/schedule", label: "Book a 30-minute call" }}
      />
    </>
  );
}
