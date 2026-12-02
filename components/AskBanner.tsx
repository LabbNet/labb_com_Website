// Slim Ask Labb band under the hero on inner pages: a question box that opens Ask Labb with the question filled in.
export function AskBanner() {
  return (
    <section className="ask-band" aria-label="Ask Labb">
      <div className="wrap ask-band-in">
        <div className="ask-band-text">
          <img src="/img/ask-labb-icon.svg" alt="" width={52} height={52} className="ask-band-ico" />
          <span className="ask-band-kicker">Ask Labb</span>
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
