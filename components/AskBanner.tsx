// Slim Ask an Expert band under the hero on inner pages: a question box that opens Ask an Expert with the question filled in.
export function AskBanner() {
  return (
    <section className="ask-band" aria-label="Ask an Expert">
      <div className="wrap ask-band-in">
        <div className="ask-band-text">
          <span className="ask-band-kicker">Ask an Expert</span>
          <p><strong>Got a day-to-day drug testing or screening question?</strong> Ask it on labb.com. Free answers from the Labb guidebooks, any time, for employers, clinics, TPAs and everyone in between.</p>
        </div>
        <form action="/ask" method="get" className="ask-band-form">
          <label htmlFor="ask-band-q" className="sr-only">Your question</label>
          <input id="ask-band-q" name="q" maxLength={300} placeholder="e.g. How long is THC detectable in oral fluid?" />
          <button className="btn btn-primary" type="submit">Ask</button>
        </form>
      </div>
    </section>
  );
}
