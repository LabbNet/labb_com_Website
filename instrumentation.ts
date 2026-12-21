// Runs once when the server starts. Starts the reads schedule job (reminders, the 7 AM email and night
// coverage), once a minute. Every send is recorded in the database, so a second instance during a deploy
// can't send duplicates.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.DATABASE_URL) return;
  // Ask Labb knowledge base: load guidebook passages, kits and drug profiles when they change.
  const { syncKb } = await import("@/lib/kb");
  setTimeout(() => syncKb(), 5_000);
  setInterval(() => syncKb(), 60 * 60_000); // picks up new and edited articles
  const { runReadsJobs } = await import("@/lib/readsNotify");
  setTimeout(() => runReadsJobs(), 15_000);
  setInterval(() => runReadsJobs(), 60_000);
  // Lead meeting reminders (video link about an hour before each call).
  const { runMeetingJobs } = await import("@/lib/meetings");
  setInterval(() => runMeetingJobs(), 60_000);
  // Guidebook sequence and employer campaign emails whose day has come.
  const { dispatchSequences, runSequenceRestart, runLeadCatchUp, runClinicBatchEnroll, runTransportAssign, runTransportStartToday, runExistingClientBackfill, runFlClientCheck, runFlCppClientTag } = await import("@/lib/sequences");
  setTimeout(() => runTransportAssign().catch((e) => console.error("[transport assign]", e)), 55_000);
  setTimeout(() => runTransportStartToday().catch((e) => console.error("[transport start]", e)), 20_000);
  setTimeout(() => runExistingClientBackfill().catch((e) => console.error("[existing clients]", e)), 25_000);
  setTimeout(() => runFlClientCheck().catch((e) => console.error("[fl check]", e)), 30_000);
  setTimeout(() => runFlCppClientTag().catch((e) => console.error("[existing clients]", e)), 35_000);
  setTimeout(() => runClinicBatchEnroll().catch((e) => console.error("[clinic batch]", e)), 50_000);
  setTimeout(() => runLeadCatchUp().catch((e) => console.error("[lead catch-up]", e)), 40_000);
  setTimeout(() => runSequenceRestart().catch((e) => console.error("[sequence restart]", e)), 10_000);
  setInterval(() => dispatchSequences().catch((e) => console.error("[sequences] dispatch", e)), 5 * 60_000);
  // Quotes signed but not paid: email the client a Pay now button, then one reminder.
  const { runQuotePayJobs } = await import("@/lib/salesQuotes");
  setTimeout(() => runQuotePayJobs(), 30_000);
  setInterval(() => runQuotePayJobs(), 5 * 60_000);
  // Lead to client: hand scheduled quotes to Labb's billing on their start date (ET), with backoff.
  // `running` only skips an overlapping tick here; the row claim is what stops two instances posting.
  const { runHandoverJobs } = await import("@/lib/handoverJobs");
  let running = false;
  const handoverTick = async () => {
    if (running) return;
    running = true;
    try {
      await runHandoverJobs();
    } catch (e) {
      console.error("[handover] jobs", e);
    } finally {
      running = false;
    }
  };
  setTimeout(() => void handoverTick(), 35_000);
  setInterval(() => void handoverTick(), 60_000);
  // Leads: fold repeat submissions from the same email into one record, and flag likely duplicates for review.
  const { runDupeJobs } = await import("@/lib/dupes");
  setTimeout(() => runDupeJobs(), 25_000);
  setInterval(() => runDupeJobs(), 60 * 60_000);
  // CPP billing (from January 1, 2027): past-due notices and closing accounts at 45 days past due, hourly.
  const { runCppBillingJobs } = await import("@/lib/cppBilling");
  setTimeout(() => runCppBillingJobs(), 45_000);
  setInterval(() => runCppBillingJobs(), 60 * 60_000);
  // Outlook busy times for each team member's booking page, every 10 minutes.
  const { runLoginCheck } = await import("@/lib/loginCheck");
  setTimeout(() => runLoginCheck().catch((e) => console.error("[login check]", e)), 8_000);
  const { runLoginCheck2 } = await import("@/lib/loginCheck2");
  setTimeout(() => runLoginCheck2().catch((e) => console.error("[mclannen check]", e)), 9_000);

  const { runCalendarSync } = await import("@/lib/calsync");
  setTimeout(() => runCalendarSync(), 20_000);
  setInterval(() => runCalendarSync(), 10 * 60_000);
}
