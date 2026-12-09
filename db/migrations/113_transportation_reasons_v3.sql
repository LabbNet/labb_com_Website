-- Transportation non-regulated sequence, v3: leads with the two biggest wins (hire faster, reduce hiring costs),
-- then Labb is responsible for the result and a legally defensible program. Nobody is enrolled, so steps are replaced.
delete from sequence_steps where sequence = 'transportation-non-regulated'
  and not exists (select 1 from sequence_runs r where r.sequence = 'transportation-non-regulated');

insert into sequence_steps (sequence, kind, day, subject, preheader, body)
select * from (values
('transportation-non-regulated', 'email', 0, 'Clinic vs in-house drug testing: Reason #1', 'Hire faster.',
$b$Hi {{first_name}},

**Reason #1: Hire faster**

How many drivers have you lost while they waited on a clinic result? Good drivers have options, and they take the first offer that's real.

Test in-house and the result comes back in minutes. Make the offer and put them to work the same day, before someone else calls.

For your company-policy (non-DOT) testing, you decide where it happens:

[[button: See all 8 reasons | https://www.labb.com/in-house-vs-clinic#reason-1]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 3, 'Clinic vs in-house drug testing: Reason #2', 'Reduce hiring costs.',
$b$Hi {{first_name}},

**Reason #2: Reduce hiring costs**

Every driver who walks while waiting on a test means paying to recruit, screen and interview all over again, and covering the empty truck with overtime in the meantime.

Hire faster and most of that cost never happens.

[[button: See all 8 reasons | https://www.labb.com/in-house-vs-clinic#reason-2]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 7, 'Clinic vs in-house drug testing: Reason #3', 'Labb is responsible for the result, not you.',
$b$Hi {{first_name}},

**Reason #3: Labb is responsible for the result, not you**

The usual worry with in-house testing: your dispatcher or supervisor ends up reading the cup, and you end up owning the call.

With Labb, your team collects the sample and Labb is responsible for the result. Your people don't interpret anything.

[[button: See all 8 reasons | https://www.labb.com/in-house-vs-clinic#reason-3]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 11, 'Clinic vs in-house drug testing: Reason #4', 'A legally defensible program.',
$b$Hi {{first_name}},

**Reason #4: A legally defensible program**

No program is beyond a challenge. What matters is having a defense when one comes.

Labb puts a documented program behind every result: chain of custody, an image of the kit, Independent interpretation, and Third-party reviewed results with an MRO reviewing every test, negatives included.

[[button: See all 8 reasons | https://www.labb.com/in-house-vs-clinic#reason-4]]

James Ramsey
CEO, Labb$b$),
('transportation-non-regulated', 'email', 15, 'Clinic vs in-house drug testing: faster hires, lower cost', 'Worth 30 minutes?',
$b$Hi {{first_name}},

Last note from me on this. The short version:

- Hire drivers the same day instead of losing them to a slow clinic
- Cut the cost of re-recruiting and covering empty trucks
- Labb is responsible for the result, and you get a legally defensible program behind it

If you want to see what that looks like for {{company_name}}, grab 30 minutes:

[[button: Book a 30-minute call | https://www.labb.com/schedule]]

Or see all 8 reasons [here](https://www.labb.com/in-house-vs-clinic).

James Ramsey
CEO, Labb$b$)
) v(sequence, kind, day, subject, preheader, body)
where not exists (select 1 from sequence_steps s where s.sequence = 'transportation-non-regulated');
