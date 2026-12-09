-- Transportation non-regulated sequence, v2: the page now has 8 reasons (Independent interpretation and
-- Third-party reviewed results merged into one; observed collection dropped since it isn't true for urine).
-- Nobody is enrolled, so the steps are replaced.
update email_sequences set
  description = 'Five short emails from James over 15 days for transportation and trucking companies about their non-DOT testing. Each one gives one reason in-house testing beats the clinic and links to the reasons page.',
  updated_at = now()
where slug = 'transportation-non-regulated';

delete from sequence_steps where sequence = 'transportation-non-regulated'
  and not exists (select 1 from sequence_runs r where r.sequence = 'transportation-non-regulated');

insert into sequence_steps (sequence, kind, day, subject, preheader, body)
select * from (values
('transportation-non-regulated', 'email', 0, 'Clinic vs in-house drug testing: Reason #3', 'Save time.',
$b$Hi {{first_name}},

**Reason #3: Save time**

A five-minute drug test at the clinic costs a driver half a shift. The drive over, the waiting room, the drive back. That's a route that doesn't run.

Tested in-house at the yard or terminal, they're back on the road in minutes.

For your company-policy (non-DOT) testing, you decide where it happens. Here's why carriers are bringing it in-house:

[[button: See all 8 reasons | https://www.labb.com/in-house-vs-clinic#reason-3]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 3, 'Clinic vs in-house drug testing: Reason #4', 'Independent interpretation and Third-party reviewed results.',
$b$Hi {{first_name}},

**Reason #4: Independent interpretation and Third-party reviewed results**

At a clinic, the person holding the cup decides what a faint line means. Negatives get filed and never looked at again.

With Labb, the result is interpreted by the digital reader, not by whoever is in the room. Then an MRO reviews every test, negative rapid tests included. Non-negatives go to the lab for confirmation before you act.

[[button: See all 8 reasons | https://www.labb.com/in-house-vs-clinic#reason-4]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 7, 'Clinic vs in-house drug testing: Reason #1', 'Test the moment it matters.',
$b$Hi {{first_name}},

**Reason #1: Test the moment it matters**

After an accident or a reasonable-suspicion call, every hour spent getting a driver to the clinic is an hour the test can't account for.

In-house, the test happens on the spot, while it still means something.

[[button: See all 8 reasons | https://www.labb.com/in-house-vs-clinic#reason-1]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 11, 'Clinic vs in-house drug testing: Reason #7', 'A record of every test.',
$b$Hi {{first_name}},

**Reason #7: A record of every test**

When an insurer, an attorney or an unemployment claim asks how you made a call, "the clinic said so" doesn't go far.

With Labb, every test is documented with chain of custody, the result and an image of the kit. You can show anyone exactly what happened, in seconds.

[[button: See all 8 reasons | https://www.labb.com/in-house-vs-clinic#reason-7]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 15, 'Clinic vs in-house drug testing: Reason #2', 'Hire the same day.',
$b$Hi {{first_name}},

**Reason #2: Hire the same day**

Waiting days on a clinic result is how good drivers end up working for someone else. In-house rapid results come back in minutes, so a new hire can start the same day.

That's the last reason I'll send. If you want to see what in-house testing would look like for {{company_name}}, grab 30 minutes:

[[button: Book a 30-minute call | https://www.labb.com/schedule]]

Or see all 8 reasons [here](https://www.labb.com/in-house-vs-clinic).

James Ramsey
CEO, Labb$b$)
) v(sequence, kind, day, subject, preheader, body)
where not exists (select 1 from sequence_steps s where s.sequence = 'transportation-non-regulated');
