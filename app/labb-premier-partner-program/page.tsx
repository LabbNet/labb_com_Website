import Link from "next/link";
import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/ui";
import { PageHero } from "@/components/PageHero";
import { LppForm } from "@/components/LppForm";

export const metadata: Metadata = {
  title: "Labb Premier Partner Program | Open Your Clinic or Collection Site with Labb",
  description:
    "Opening a drug testing clinic or collection site, or recently opened? The Labb Premier Partner Program gives you top Labb support and assistance: a branded website, Labb SEO, a pre-launch market analysis and prospect list, marketing, and a launch plan. No royalties. No territories.",
  alternates: { canonical: "/labb-premier-partner-program" },
};

const PROMISE = ["Top Labb support and assistance", "No royalties", "No geographic territories", "Marketing assistance", "Business development"];

const I = {
  web: <><rect x="3" y="4" width="18" height="14" rx="2" /><path d="M3 8h18M8 21h8M12 18v3" /></>,
  sign: <><path d="M4 4h16v10H4z" /><path d="M8 14v6M16 14v6M8 9h8" /></>,
  mega: <><path d="M3 11l15-6v14L3 13z" /><path d="M7 13v5a2 2 0 0 0 4 0v-3.5" /></>,
  plan: <><path d="M9 11l3 3 8-8" /><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9" /></>,
  cap: <><path d="M22 10L12 5 2 10l10 5 10-5z" /><path d="M6 12v5c3 2 9 2 12 0v-5" /></>,
  team: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.9.8 3.1 2.5 3.5 5.2" /></>,
  noroy: <><circle cx="12" cy="12" r="9" /><path d="M5.6 5.6l12.8 12.8" /></>,
  map: <><path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2z" /><path d="M9 4v14M15 6v14" /></>,
  head: <><path d="M3 12a9 9 0 0 1 18 0v4a2 2 0 0 1-2 2h-1v-6h3M3 12v4a2 2 0 0 0 2 2h1v-6H3" /></>,
  grow: <><path d="M3 17l6-6 4 4 8-8" /><path d="M14 7h7v7" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  box: <><path d="M21 8l-9-5-9 5 9 5 9-5z" /><path d="M3 8v8l9 5 9-5V8M12 13v8" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.5-4.5" /></>,
  target: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></>,
};
const Icon = ({ d }: { d: React.ReactNode }) => (
  <span className="lpp-icon" aria-hidden="true"><svg viewBox="0 0 24 24">{d}</svg></span>
);

const PACKAGE = [
  { i: I.web, t: "Branded Labb website", b: "A professional website for your location, built and hosted by Labb, so customers can find you and book from day one." },
  { i: I.sign, t: "Labb Premier Partner logo for your signs", b: "Show customers you're backed by Labb. Use the Labb Premier Partner logo on your storefront, signage and print materials." },
  { i: I.mega, t: "Labb marketing", b: "Pre-launch campaigns, open house promotion and ongoing marketing to help bring employers and new clients to your door." },
  { i: I.search, t: "Labb SEO", b: "Search optimization designed to help drive walk-in customers and more, so people searching for drug testing near you find your location." },
  { i: I.target, t: "Market segment analysis and prospect list", b: "Before you open, Labb completes a market segment analysis of your area and builds an extensive list of prospects to target." },
  { i: I.plan, t: "Labb launch plan", b: "A 12-month roadmap that starts six months before you open, with clear milestones at every stage." },
  { i: I.cap, t: "Training", b: "Training starts six months before opening, so you and your team know Labb technology and products before your first customer walks in." },
  { i: I.team, t: "Support, consulting and business development", b: "A Labb team in your corner for consulting, client presentations and business development as you grow." },
];

const ROADMAP = [
  { when: "6 months pre-opening", t: "Training begins", b: "You and your team start training on Labb technology, products and operations, well ahead of opening day." },
  { when: "90 days pre-opening", t: "Pre-launch marketing", b: "A pre-launch marketing campaign, created and managed by Labb, goes to work on your prospect list, showcasing the technology and your new location and building invitations to your open house." },
  { when: "Launch week", t: "Open house", b: "Your clinic hosts a lunch and a short presentation of Labb technology for local employers and prospects, turning opening week into your first sales event.", launch: true },
  { when: "90 days post-opening", t: "Heavy marketing and new client presentations", b: "Labb ramps up marketing and supports presentations to new clients to build steady volume in your first quarter." },
  { when: "6 months post-opening", t: "Launch regulated testing", b: "With your operation established, you add regulated testing to serve a wider range of employers." },
  { when: "12 months post-opening", t: "Expanded products and services", b: "Grow revenue per client by adding more Labb products and services to your offering." },
];

const WHY = [
  { i: I.head, t: "Top Labb support and assistance", b: "A Labb team you can call, with consulting and hands-on help from people who have been in drug testing since 1997." },
  { i: I.box, t: "Partner-only products", b: "Some new Labb products will only be available to branded Labb Premier Partners." },
  { i: I.noroy, t: "No royalties", b: "Labb doesn't take a percentage of your revenue." },
  { i: I.map, t: "No geographic territories", b: "No assigned territory limits on where you do business." },
  { i: I.mega, t: "Marketing assistance", b: "Campaigns, collateral and open house support to build awareness." },
  { i: I.grow, t: "Business development", b: "Help with client presentations and growing your account base." },
  { i: I.plus, t: "And more", b: "Access to Labb technology, training resources and partner-only tools as your business grows." },
];

const JOIN = [
  { t: "Contact Labb", b: "Fill out the form below and tell us about your plans." },
  { t: "Consultation", b: "A Labb team member walks you through the program, details and fit." },
  { t: "Join the program", b: "Complete your partner agreement with Labb." },
  { t: "Build your launch plan", b: "Set your opening date and map out the 12-month roadmap together." },
  { t: "Start training", b: "Training begins six months before opening day." },
];

const FIT = [
  "Planning to open a drug testing clinic or collection site",
  "Six months or more from opening, or ready to start now",
  "Looking for customers on day one, not month six",
  "Wanting support without royalties or territory limits",
];

const Check = () => <span className="lpp-chk" aria-hidden="true"><svg viewBox="0 0 12 12"><path d="M2 6.5l2.5 2.5L10 3.5" /></svg></span>;

export default function LabbPremierPartnerProgram() {
  return (
    <>
      <PageHero
        eyebrow="Labb Premier Partner Program"
        title={<>Opening a clinic or collection site? <span className="em">Labb is with you every step.</span></>}
        lede="Clinics in the Labb Premier Partner Program get top support and assistance from Labb, from six months before opening through the first year and beyond: a branded website, Labb SEO, a pre-launch market analysis and prospect list, Labb marketing, training and a step-by-step launch plan."
        primary={{ href: "#contact", label: "Contact Labb for details" }}
        secondary={{ href: "#roadmap", label: "See the launch plan" }}
        art={false}
      />
      <div className="lpp-promise">
        <div className="wrap">
          <ul>{PROMISE.map((p) => <li key={p}><Check />{p}</li>)}</ul>
        </div>
      </div>
      <Breadcrumbs items={[{ name: "Testing professionals", href: "/testing-professionals" }, { name: "Labb Premier Partner Program", href: "/labb-premier-partner-program" }]} />

      <section className="section">
        <div className="wrap split" style={{ alignItems: "center" }}>
          <div>
            <span className="eyebrow">Top support and assistance</span>
            <h2>You focus on opening your doors. Labb is right beside you.</h2>
            <p className="intro" style={{ marginBottom: 0 }}>Most new clinics open on their own and then start looking for customers. Labb Premier Partners get a Labb team behind them the whole way: consulting, training, marketing and business development, starting months before opening day.</p>
          </div>
          <div className="lpp-callout">
            <p><strong>No royalties. No territories.</strong> Your revenue stays your revenue, and you&apos;re free to grow wherever your business takes you, with strong Labb team support, consulting, marketing and business development when you need it.</p>
          </div>
        </div>
      </section>

      <section className="section soft" id="package">
        <div className="wrap">
          <span className="eyebrow">What&apos;s in the package</span>
          <h2>Everything you need to launch strong</h2>
          <p className="intro">A high-level look at what Labb Premier Partners receive. Contact Labb for full program details.</p>
          <div className="lpp-grid g4">
            {PACKAGE.map((c) => <div key={c.t} className="lpp-card"><Icon d={c.i} /><h3>{c.t}</h3><p>{c.b}</p></div>)}
          </div>
        </div>
      </section>

      <section className="lpp-prelaunch">
        <div className="wrap lpp-prelaunch-grid">
          <div>
            <span className="eyebrow">Done for you before opening day</span>
            <h2>Labb builds your market before you open</h2>
            <p>Most new clinics open and hope customers find them. Labb Premier Partners start with a plan for exactly who to reach.</p>
          </div>
          <ol>
            <li><strong>Market segment analysis</strong><span>Labb studies the employers and other customer segments in your area before launch, so you know where the volume is.</span></li>
            <li><strong>An extensive prospect list</strong><span>Labb builds the list of local businesses and organizations to target, ready before your doors open.</span></li>
            <li><strong>A pre-launch marketing campaign</strong><span>Created and managed by Labb, aimed at your prospect list and your open house.</span></li>
          </ol>
        </div>
      </section>

      <section className="section" id="roadmap">
        <div className="wrap">
          <span className="eyebrow">The Labb launch plan</span>
          <h2>From six months out to twelve months in</h2>
          <p className="intro">Every Labb Premier Partner follows a proven rollout plan, with Labb support at each step, so you have momentum before opening day and keep building after it.</p>
          <ol className="lpp-timeline">
            {ROADMAP.map((s, i) => (
              <li key={s.t} className={s.launch ? "launch" : undefined}>
                <span className="lpp-dot">{i + 1}</span>
                <div className="lpp-step">
                  <span className="lpp-when">{s.when}</span>
                  <h3>{s.t}</h3>
                  <p>{s.b}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="section lpp-why">
        <div className="wrap">
          <span className="eyebrow">Why partner with Labb</span>
          <h2>Built for your independence</h2>
          <p className="intro">The Labb Premier Partner Program puts top Labb support behind you, without holding you back.</p>
          <div className="lpp-grid">
            {WHY.map((c, i) => <div key={c.t} className={`lpp-card${i === WHY.length - 1 && WHY.length % 3 === 1 ? " lpp-wide" : ""}`}><Icon d={c.i} /><h3>{c.t}</h3><p>{c.b}</p></div>)}
          </div>
        </div>
      </section>

      <section className="section" id="join">
        <div className="wrap split" style={{ alignItems: "start" }}>
          <div>
            <span className="eyebrow">How to join</span>
            <h2>Getting started is simple</h2>
            <ol className="lpp-join">
              {JOIN.map((j) => <li key={j.t}><strong>{j.t}</strong><span>{j.b}</span></li>)}
            </ol>
          </div>
          <div className="lpp-fit">
            <h3>The program is a fit if you are:</h3>
            <ul>{FIT.map((f) => <li key={f}><Check />{f}</li>)}</ul>
            <Link href="#contact" className="btn btn-primary" style={{ marginTop: 8 }}>Contact Labb</Link>
          </div>
        </div>
      </section>

      <section className="section lpp-form-section" id="contact">
        <div className="wrap lpp-form-grid">
          <div>
            <span className="eyebrow">Contact Labb for details</span>
            <h2>Let&apos;s plan your opening</h2>
            <p className="intro">Tell us where you are in your plans. A Labb team member will reach out to schedule a consultation and share full program details.</p>
          </div>
          <LppForm />
        </div>
        <div className="wrap">
          <p className="lpp-disclaimer"><strong>Disclaimer:</strong> Labb makes no guarantees as to the success of any clinic or collection site. Labb&apos;s programs are designed with decades of experience supporting companies in the drug testing industry.</p>
        </div>
      </section>
    </>
  );
}
