-- Transportation non-regulated sequence, rewritten: short "Clinic vs in-house drug testing: Reason #N" emails,
-- each driving to the 10 reasons page (/in-house-vs-clinic). Nobody was enrolled, so the steps are replaced.
update email_sequences set
  description = 'Five short emails from James over 15 days for transportation and trucking companies about their non-DOT testing. Each one gives one reason in-house testing beats the clinic and links to the 10 reasons page.',
  updated_at = now()
where slug = 'transportation-non-regulated';

delete from sequence_steps where sequence = 'transportation-non-regulated'
  and not exists (select 1 from sequence_runs r where r.sequence = 'transportation-non-regulated');

insert into sequence_steps (sequence, kind, day, subject, preheader, body)
select * from (values
('transportation-non-regulated', 'email', 0, 'Clinic vs in-house drug testing: Reason #5', 'Save time.',
$b$Hi {{first_name}},

**Reason #5: Save time**

A five-minute drug test at the clinic costs a driver half a shift. The drive over, the waiting room, the drive back. That's a route that doesn't run.

Tested in-house at the yard or terminal, they're back on the road in minutes.

For your company-policy (non-DOT) testing, you decide where it happens. Here are all 10 reasons carriers are bringing it in-house:

[[button: See the 10 reasons | https://www.labb.com/in-house-vs-clinic#reason-5]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 3, 'Clinic vs in-house drug testing: Reason #3', 'Independent interpretation.',
$b$Hi {{first_name}},

**Reason #3: Independent interpretation**

At a clinic, the person holding the cup decides what a faint line means. That's a judgment call, and it can go either way.

With Labb, the kit is captured on a phone or tablet and the result is interpreted by the digital reader, not by whoever is in the room. Same standard on every test, and an image of every kit is saved.

[[button: See the 10 reasons | https://www.labb.com/in-house-vs-clinic#reason-3]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 7, 'Clinic vs in-house drug testing: Reason #4', 'Third-party reviewed results.',
$b$Hi {{first_name}},

**Reason #4: Third-party reviewed results**

Most programs only send non-negative results to an MRO. Negatives get filed and forgotten, until one gets challenged.

With Labb, an MRO reviews every test, including negative rapid tests. Non-negatives go to the lab for confirmation and MRO review before you act on anything.

[[button: See the 10 reasons | https://www.labb.com/in-house-vs-clinic#reason-4]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 11, 'Clinic vs in-house drug testing: Reason #1', 'Test the moment it matters.',
$b$Hi {{first_name}},

**Reason #1: Test the moment it matters**

After an accident or a reasonable-suspicion call, every hour spent getting a driver to the clinic is an hour the test can't account for.

In-house, the test happens on the spot, while it still means something.

[[button: See the 10 reasons | https://www.labb.com/in-house-vs-clinic#reason-1]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 15, 'Clinic vs in-house drug testing: Reason #2', 'Hire the same day.',
$b$Hi {{first_name}},

**Reason #2: Hire the same day**

Waiting days on a clinic result is how good drivers end up working for someone else. In-house rapid results come back in minutes, so a new hire can start the same day.

That's the last reason I'll send. If you want to see what in-house testing would look like for {{company_name}}, grab 30 minutes:

[[button: Book a 30-minute call | https://www.labb.com/schedule]]

Or see all 10 reasons [here](https://www.labb.com/in-house-vs-clinic).

James Ramsey
CEO, Labb$b$)
) v(sequence, kind, day, subject, preheader, body)
where not exists (select 1 from sequence_steps s where s.sequence = 'transportation-non-regulated');
