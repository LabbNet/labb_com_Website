-- Labb-written follow-up sequences CPP members can start for their own leads (in addition to the guidebook sequences).
-- cpp: shown to CPP members in their portal. stop_on: lead statuses that end a run (null = the default list).
alter table email_sequences add column if not exists cpp boolean not null default false;
alter table email_sequences add column if not exists stop_on text[];

insert into email_sequences (slug, name, description, from_name, footer_why, cpp, stop_on) values
('cpp-new-lead-intro', 'New lead introduction',
 'Four emails over 14 days introducing the member''s clinic to a new employer lead. Ends when the lead asks for a quote, gets one, or closes.',
 'Labb', 'You''re receiving this because you''ve been in touch with {{clinic_name}} about drug testing or screening.', true, null),
('cpp-quote-follow-up', 'Quote follow-up',
 'Four emails over 17 days after a quote is sent. Keeps going while the quote is out; ends when the lead is won, lost, not qualified or becomes a client.',
 'Labb', 'You''re receiving this because {{clinic_name}} sent you a quote for drug testing or screening.', true,
 array['won', 'existing-client', 'not-qualified', 'lost']),
('cpp-after-meeting', 'After-meeting follow-up',
 'Three emails over 7 days after a call or meeting: thanks and next steps, a resource for their team, and a check-in.',
 'Labb', 'You''re receiving this because you met with {{clinic_name}} about drug testing or screening.', true,
 array['won', 'existing-client', 'not-qualified', 'lost']),
('cpp-reengage', 'Re-engage a cold lead',
 'Three emails over 21 days for a lead that went quiet: a check-in, three questions about their program, and a last note.',
 'Labb', 'You''re receiving this because you''ve been in touch with {{clinic_name}} about drug testing or screening.', true, null)
on conflict (slug) do nothing;

insert into sequence_steps (sequence, kind, day, subject, preheader, body)
select * from (values
-- New lead introduction
('cpp-new-lead-intro', 'email', 0, 'Drug testing for {{company_name}}', 'A quick introduction from {{clinic_name}}.',
$b$Hi {{first_name}},

I'm {{member_name}} with {{clinic_name}}. We help employers run drug testing and background screening that's fast, fair and documented.

A few things employers tell us they like about working with us:

- Rapid results, read by a digital reader instead of by eye, so every result is consistent and objective
- Testing at our clinic or right in your office, whichever works for your team
- Lab confirmation and Medical Review Officer review when a result needs it
- One place to order tests, see results and keep your records

If drug testing is on your list this year, I'd be glad to walk you through how it would work for {{company_name}}.

{{booking_button}}

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
('cpp-new-lead-intro', 'email', 3, 'What does drug testing actually cost?', 'The short answer, and a free guide with the long one.',
$b$Hi {{first_name}},

One of the first questions employers ask is what drug testing costs. The honest answer is that it depends on three things:

1. The type of test (urine, oral fluid or hair) and the panel
2. Whether you test in your office or send people to a clinic
3. How many results need to go to the lab for confirmation

Most employers spend more than they need to because nobody set up the program with those three things in mind.

Labb's free guide breaks it down:

[[button: Read the drug testing cost guidebook | https://www.labb.com/resources/drug-testing-cost-guidebook]]

Or reply with roughly how many people you test a month, and I'll put together a quote for {{company_name}}.

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
('cpp-new-lead-intro', 'email', 8, 'Testing in your office, without the guesswork', 'Faster hiring and no lost shifts.',
$b$Hi {{first_name}},

More employers are testing in their own office instead of sending every applicant across town. It means faster hiring, no lost shifts and no waiting days for a result.

The question we hear most is "Can my staff read these tests?" The better question is whether every result is read the same way, every time.

When a person reads a rapid test by eye, what they already believe can tip the call on a faint line. A digital reader captures the test image and documents every result the same way. An objective read protects the employee, the employer and the person running the test.

We set up in-office testing for employers, train your team, and stay on call when you have questions. If you'd like to see how it works, let's find a time.

{{booking_button}}

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
('cpp-new-lead-intro', 'email', 14, 'Should I close your file?', 'One last note from {{clinic_name}}.',
$b$Hi {{first_name}},

I haven't heard back, so I'll assume the timing isn't right for {{company_name}}. No problem at all.

If anything changes, whether that's a new hire push, a new contract that requires testing, or a result you need help with, reply to this email or call me. I'm happy to help.

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
-- Quote follow-up
('cpp-quote-follow-up', 'email', 2, 'Any questions on your quote?', 'Making sure it came through and makes sense.',
$b$Hi {{first_name}},

I wanted to make sure the quote I sent for {{company_name}} came through and that everything in it makes sense.

Here's what happens when you're ready:

1. You review and sign the quote online
2. We set up your account and get your supplies ordered
3. Your team starts testing, at our clinic or in your office

If anything in the quote doesn't fit what you need, tell me and I'll adjust it.

{{booking_button}}

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
('cpp-quote-follow-up', 'email', 5, 'What comes with your quote', 'More than a price per test.',
$b$Hi {{first_name}},

A quote shows a price per test, but here's what comes with it when you work with {{clinic_name}}:

- Results read by a digital reader and documented automatically, so every result is consistent and defensible
- Lab confirmation and Medical Review Officer review when a result needs a closer look
- Online access to order tests, see results and keep your records in one place
- Training for your team if you test in your office
- A local team you can call when you have a question

If it would help to talk it through with your team, I'm happy to join a quick call.

{{booking_button}}

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
('cpp-quote-follow-up', 'email', 10, 'Is the timing right?', 'If something is holding things up, I can probably help.',
$b$Hi {{first_name}},

Quotes often sit for a simple reason: someone else needs to sign off, the budget isn't set yet, or the timing isn't right.

If any of those apply to {{company_name}}, just tell me. I can:

- Send a short summary you can forward to whoever approves it
- Adjust the quote to start smaller and grow from there
- Hold off and check back when the timing is better

Reply with what works, and I'll take it from there.

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
('cpp-quote-follow-up', 'email', 17, 'Closing out your quote', 'One last check before I close it out.',
$b$Hi {{first_name}},

I haven't heard back on the quote for {{company_name}}, so I'll close it out for now.

If you'd like to move forward later, reply to this email. Pricing can change, so I'll confirm everything is still current before you sign.

Thanks for considering {{clinic_name}}.

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
-- After-meeting follow-up
('cpp-after-meeting', 'email', 0, 'Thanks for your time', 'A quick recap and next steps.',
$b$Hi {{first_name}},

Thanks for taking the time to talk with me about drug testing for {{company_name}}.

Here's what happens next:

- I'll put together a quote based on what we discussed, if I haven't sent it already
- If your team has questions, reply to this email and I'll answer them
- When you're ready, we'll set up your account and get your team started

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
('cpp-after-meeting', 'email', 3, 'A resource for your team', 'A free guidebook built for {{industry_employers}}.',
$b$Hi {{first_name}},

After we talked, I thought your team might find this useful. Labb's free guidebook for {{industry_employers}} covers how rapid tests work, what happens after a non-negative result, testing in-office versus at the clinic, and best practices for privacy and records.

{{guidebook_button}}

Every Labb guidebook also has a matching online certification, so the people running your program can show they're trained.

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
('cpp-after-meeting', 'email', 7, 'Checking in', 'Anything else you need from me?',
$b$Hi {{first_name}},

Just checking in after our conversation. Is there anything else you need from me to make a decision for {{company_name}}?

If it would help to bring someone else from your team into the conversation, pick a time and I'll walk them through it.

{{booking_button}}

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
-- Re-engage a cold lead
('cpp-reengage', 'email', 0, 'Still thinking about drug testing?', 'A quick check-in from {{clinic_name}}.',
$b$Hi {{first_name}},

We talked a while back about drug testing for {{company_name}}, and I wanted to check in.

A lot can change in a few months: new hires, a new contract that requires testing, or a result that didn't go the way you expected. If drug testing is back on your list, I'd be glad to pick up where we left off.

{{booking_button}}

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
('cpp-reengage', 'email', 7, 'Three questions about your testing program', 'Worth a quick look, whoever you test with.',
$b$Hi {{first_name}},

Whoever you test with today, these three questions are worth asking about your program:

1. Who reads your rapid test results, and would two people read the same test the same way?
2. If a result is ever questioned, can you show exactly how it was collected, read and documented?
3. What happens after a non-negative result, and does your team know the steps?

If any of those gave you pause, Labb's free guidebook for {{industry_employers}} walks through each one.

{{guidebook_button}}

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$),
('cpp-reengage', 'email', 21, 'Last note from me', 'I''ll stop here.',
$b$Hi {{first_name}},

This is my last note for now. I don't want to fill your inbox.

If drug testing or background screening comes up for {{company_name}} down the road, reply to this email or call me. I'm happy to help whenever the timing is right.

{{member_name}}
{{clinic_name}}
{{member_contact}}$b$)
) v(sequence, kind, day, subject, preheader, body)
where not exists (select 1 from sequence_steps t where t.sequence = v.sequence);
