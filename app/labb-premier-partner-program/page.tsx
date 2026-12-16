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
  layout: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M9 9v11" /></>,
  palette: <><path d="M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.6 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5C21 6.6 17 3 12 3z" /><circle cx="7.5" cy="10.5" r="1" /><circle cx="12" cy="7.5" r="1" /><circle cx="16.5" cy="10.5" r="1" /></>,
  rocket: <><path d="M5 15c-1.5 1.3-2 4-2 6 2 0 4.7-.5 6-2" /><path d="M9 15l-3-3c1-3.5 4.5-8 12-9-1 7.5-5.5 11-9 12z" /><circle cx="15" cy="9" r="1.5" /></>,
  spark: <><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /></>,
  cart: <><circle cx="9" cy="20" r="1.5" /><circle cx="18" cy="20" r="1.5" /><path d="M2 3h3l2.7 12.4a1 1 0 0 0 1 .8h9.6a1 1 0 0 0 1-.8L21 7H6" /></>,
  pin: <><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  cup: <><path d="M7 3h10l-1 18H8z" /><path d="M7.4 9h9.2" /></>,
  shield: <><path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z" /><path d="M9 12l2 2 4-4" /></>,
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

const SITE = [
  { i: I.layout, t: "Pick from three professional designs", b: "Choose the look you like. Labb does the build." },
  { i: I.palette, t: "Your logo, colors, services and pricing", b: "Your site is branded for your clinic, not a template that looks like everyone else's." },
  { i: I.rocket, t: "Built, hosted and launched by Labb", b: "Labb builds the site, puts it live and keeps it hosted." },
  { i: I.spark, t: "Edit it yourself with the AI editor", b: "Change hours, prices or pages by asking the built-in AI editor. No developer needed." },
  { i: I.search, t: "SEO friendly", b: "Built with Labb SEO to help drive walk-in customers and more." },
  { i: I.cart, t: "Online store add-on", b: "Add eCommerce when you want to sell tests online." },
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
        title={<><span className="lpp-h1-line">Opening a clinic or collection site?</span> <span className="lpp-h1-line">Open with Labb&apos;s Premier Support.</span></>}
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

      <section className="section" id="website">
        <div className="wrap lpp-site-grid">
          <div>
            <span className="eyebrow">Your clinic website</span>
            <h2>A professional website, built by Labb</h2>
            <p className="intro">Labb designs, builds and hosts your clinic&apos;s website, so customers can find you and reach you from day one.</p>
            <ul className="lpp-site-list">
              {SITE.map((f) => <li key={f.t}><Icon d={f.i} /><div><strong>{f.t}</strong><span>{f.b}</span></div></li>)}
            </ul>
          </div>
          <div className="lpp-site-art" aria-hidden="true">
            <div className="lpp-browser">
              <div className="lpp-browser-bar"><i /><i /><i /><span>yourclinic.com</span></div>
              <div className="lpp-browser-nav"><b>Your Clinic</b><span /><span /><span /><em>Book a test</em></div>
              <div className="lpp-browser-hero">
                <div><b>Drug testing in your city</b><span /><span className="short" /><em>Find a time</em></div>
                <div className="lpp-browser-pic"><svg viewBox="0 0 24 24">{I.pin}</svg></div>
              </div>
              <div className="lpp-browser-tiles">
                {[I.cup, I.cap, I.shield].map((d, i) => <div key={i}><svg viewBox="0 0 24 24">{d}</svg><span /><span className="short" /></div>)}
              </div>
              <div className="lpp-browser-ai"><svg viewBox="0 0 24 24">{I.spark}</svg>AI editor: &ldquo;Update our Saturday hours&rdquo;</div>
            </div>
            <div className="lpp-designs">
              {["Design 1", "Design 2", "Design 3"].map((d, i) => (
                <div key={d} className={`lpp-design d${i + 1}`}><div className="t" /><div className="h" /><div className="r"><span /><span /><span /></div><small>{d}</small></div>
              ))}
            </div>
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
