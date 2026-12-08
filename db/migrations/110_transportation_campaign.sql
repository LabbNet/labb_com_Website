-- New sequence: Transportation, non-regulated (non-DOT) testing. Pitch: in-house testing over the clinic,
-- independent interpretation by the digital reader, and third-party reviewed results (MRO on every test,
-- negative rapid tests included). Created empty of people: start it from the sequence page.
insert into email_sequences (slug, name, description, from_name, footer_why) values (
  'transportation-non-regulated', 'Transportation: non-regulated testing',
  'Five emails from James over 15 days for transportation and trucking companies about their non-DOT testing: in-house testing over the clinic, independent interpretation, and third-party reviewed results with MRO review on every test.',
  'James Ramsey, Labb',
  'You''re receiving this because you work in transportation and Labb thought this might help your drug testing program.'
) on conflict (slug) do nothing;

insert into sequence_steps (sequence, kind, day, subject, preheader, body)
select * from (values
('transportation-non-regulated', 'email', 0, 'Half a shift at the clinic for a five-minute test', 'What in-house testing gives a transportation company back.',
$b$Hi {{first_name}},

Quick question about your non-DOT testing: how long is a driver off the road when you send them to the clinic?

For most transportation companies it's half a shift. Drive across town, sit in the waiting room behind everyone else, give the sample, drive back. A five-minute test costs a route. A new hire waits a day or two for a result before they can start. And after an accident or a reasonable-suspicion call, every hour spent getting to the clinic is an hour the test can't account for.

For testing you run under your own company policy, not under FMCSA rules, you decide where it happens. More carriers are bringing it in-house:

- Test at the yard or terminal, at shift change, in minutes
- Post-accident and reasonable-suspicion tests happen right away, not hours later
- New hires get a result the same day and get on the road
- You set the schedule, not the clinic's hours

The catch is doing it in a way that holds up. That's what the next few emails are about: who reads the result, who reviews it, and what makes an in-house program defensible.

{{guidebook_button}}

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 3, 'Who reads the result matters more than where the test happens', 'Independent interpretation, wherever you test.',
$b$Hi {{first_name}},

The most common objection to in-house testing is a fair one: "Who's going to read the cup?"

With a rapid test, someone looks at a line and decides what it means. At a clinic or in your own office, that's the person holding the cup. And people bring things into that moment, usually without meaning to. A driver mentions a prescription and the collector expects a positive. A supervisor likes the employee and wants to see a negative. A faint line gets called whichever way the day is going.

That's the real weakness of visual reading. Not skill, but the fact that the person reading the result isn't independent of it.

A digital reader fixes that. With Labb, the collector captures an image of the test kit on a phone or tablet, and the result is interpreted by the reader, not by whoever is in the room. We call it **Independent interpretation**:

- The same standard on every test, at every location
- No collector judgment calls on faint lines
- An image of every kit saved with the result, so nothing comes down to "he said, she said"

It's also why in-house testing can be more defensible than the clinic, not less.

[[button: See how the reader works | https://www.labb.com/labb-station]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 7, 'Should a negative test be reviewed?', 'Third-party reviewed results, negatives included.',
$b$Hi {{first_name}},

Most programs only send a result to a Medical Review Officer (MRO) when it's non-negative. Negatives get filed and forgotten.

That leaves a gap. A negative result can still be challenged: in an unemployment claim, after an accident, in a dispute between a driver and a supervisor, or when an insurer asks how your program works. If the only person who ever looked at that negative was the collector, it's hard to stand behind.

With Labb, every test gets an MRO review, including negative rapid tests. We call it **Third-party reviewed results**:

- **Negative rapid tests:** reviewed by an MRO, not just filed
- **Non-negative rapid tests:** sealed, sent to the lab for confirmation, and reviewed by an MRO before you act on anything
- **Every result:** a record you can show anyone who asks how the decision was made

Put that together with Independent interpretation and your in-house results don't rest on one person's say-so. The reader interprets the test, and an independent MRO reviews the result.

{{guidebook_button}}

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 11, 'What a defensible in-house program looks like', 'A short checklist for your non-DOT testing.',
$b$Hi {{first_name}},

If you're weighing in-house testing for your non-regulated drivers, yard staff and warehouse crew, here's the short list of what makes it hold up:

1. A written policy that says who is tested, when, and for what
2. Trained collectors and a consistent collection process
3. Chain of custody documentation on every test
4. Independent interpretation: a digital reader, not a person's eye, reads the result
5. Third-party reviewed results: an MRO reviews every test, negatives included
6. Lab confirmation for every non-negative before anyone acts on it
7. Records you can pull up in seconds, with the test image attached

Labb handles 3 through 7. Your team collects the sample, captures the kit with a phone or tablet, and the paperwork, interpretation, MRO review and lab confirmations run from there. You keep the speed of testing at the yard without giving up the oversight you'd expect from a clinic.

Keep your DOT-regulated testing where it is today. This is about the testing you control.

{{guidebook_button}}

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 15, 'Want to see it for your terminals?', '30 minutes, your locations, your numbers.',
$b$Hi {{first_name}},

Last note from me on this.

If your drivers and yard staff are still going to the clinic for company-policy tests, it's worth 30 minutes to see what in-house testing would look like for {{company_name}}:

- How much time comes back to your routes
- How Independent interpretation takes the guesswork out of reading a cup
- How Third-party reviewed results put an MRO behind every test, negatives included
- What it costs per test compared with your clinic

Pick a time that works for you and I'll walk you through it.

[[button: Book a 30-minute call | https://www.labb.com/schedule]]

Or reply to this email and I'll get back to you.

James Ramsey
CEO, Labb$b$)
) v(sequence, kind, day, subject, preheader, body)
where not exists (select 1 from sequence_steps s where s.sequence = 'transportation-non-regulated');
