-- Editable email sequences: content, sender and timing live here instead of in code.
-- Steps of kind 'email' are sent on their day, counted from each person's own start date.
-- 'thanks-download' and 'thanks-quote' go out instead of the rest when the person downloads a guidebook or asks for a quote.
create table if not exists email_sequences (
  slug        text primary key,
  name        text not null,
  description text,
  from_name   text not null default 'Labb',
  reply_to    text not null default 'info@labb.com',
  footer_why  text,
  archived    boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create table if not exists sequence_steps (
  id         serial primary key,
  sequence   text not null references email_sequences(slug) on delete cascade,
  kind       text not null default 'email' check (kind in ('email', 'thanks-download', 'thanks-quote')),
  day        integer not null default 0 check (day >= 0 and day <= 365),
  subject    text not null default '',
  preheader  text,
  body       text not null default '',
  updated_at timestamptz not null default now()
);
create index if not exists sequence_steps_seq_idx on sequence_steps (sequence, kind, day);

-- Each person's own start date (scheduled starts and staggered group starts).
alter table sequence_runs add column if not exists start_at timestamptz;
update sequence_runs set start_at = created_at where start_at is null;

insert into email_sequences (slug, name, description, from_name, footer_why) values (
  'employer-campaign', 'Employer guidebook campaign',
  'Five emails from James over 18 days, each giving an employer one reason to get their industry guidebook.',
  'James Ramsey, Labb',
  'You''re receiving this because you contacted Labb about workplace drug testing or screening.'
) on conflict (slug) do nothing;

insert into sequence_steps (sequence, kind, day, subject, preheader, body)
select * from (values
('employer-campaign', 'email', 0, 'Is your drug testing program a plan or a habit?', 'A free guidebook built for {{industry_employers}}.',
$b$Hi {{first_name}},

Most employers didn't design their drug testing program. They inherited it. Someone picked a test, someone picked a clinic, and the process has run the same way ever since.

That works until it doesn't: a disputed result, a failed audit, a positive nobody knows how to handle, or a new hire who should never have made it past screening.

We wrote a guidebook for {{industry_employers}} to fix that. It's free, and it covers:

- How rapid tests work and what a result actually means
- Testing in-office versus at the clinic, and when each makes sense
- What happens after a non-negative result (lab confirmation and the MRO)
- Running drug and background screening as one program
- Best practices for collections, privacy and communicating results

It's written for the people who run the program day to day, not for lawyers or lab scientists.

{{guidebook_button}}

Over the next few emails I'll walk through the parts of the guidebook that cause employers the most trouble.

James Ramsey
CEO, Labb
info@labb.com$b$),
('employer-campaign', 'email', 3, 'The most expensive mistake in workplace testing', 'Why acting on an unconfirmed screen backfires.',
$b$Hi {{first_name}},

Here's the mistake we see most: an employer treats a non-negative rapid screen as a positive and acts on it before the result is confirmed.

A rapid test is a screen. A screen tells you a sample needs a closer look. It does not tell you an employee used drugs. Prescriptions, timing and how the test was read all affect what that line means.

The defensible process looks like this:

1. The specimen is sealed and secured per the product guidelines
2. It ships to the lab for confirmation testing
3. A Medical Review Officer (MRO) reviews the confirmed result, including any valid prescriptions
4. Only then does the employer get a final, verified result to act on

Skip a step and you're making an employment decision on an unconfirmed screen. That's where disputes, grievances and lawsuits start. It's also where costs pile up when nobody understands which results need to go to the lab.

The guidebook walks through screen versus confirm, the MRO process, and how to talk to an employee while a result is pending.

{{guidebook_button}}

James Ramsey
CEO, Labb
info@labb.com$b$),
('employer-campaign', 'email', 7, 'A clean drug test doesn''t mean a safe hire', 'How to run drug and background screening as one program.',
$b$Hi {{first_name}},

A negative drug test tells you about one thing on one day. It tells you nothing about a candidate's driving record, prior convictions relevant to the job, or whether they are who they say they are.

Most employers run drug testing and background checks as two separate processes, with two vendors, two sets of paperwork and nobody owning the whole picture. Gaps show up between them.

Background checks also come with rules employers often don't know they're breaking. Federal law sets requirements for how you disclose a check, get the candidate's authorization, and handle an adverse decision. Many states and cities add their own.

The guidebook covers:

- How drug and background screening fit together in one hiring process
- The steps required before, during and after a background check
- Where employers most often get the process wrong
- What to look for in a screening partner

{{guidebook_button}}

^ The guidebook is an educational resource, not legal advice. Check state and local requirements with your counsel.

James Ramsey
CEO, Labb
info@labb.com$b$),
('employer-campaign', 'email', 12, 'Should you bring drug testing in-house?', 'The honest tradeoffs, and the part nobody talks about.',
$b$Hi {{first_name}},

More {{industry_employers}} are testing in-office instead of sending every applicant to a clinic. Faster hiring, no lost shifts, no waiting days on a result. But in-house testing only works if it's set up right.

The question we get most is "Can my staff read these tests?" The bigger question is whether they can read them without bias.

A rapid test result is a line on a strip. When a person reads it, what they already believe can tip the call:

- An employee mentions a medication, and the reader expects a positive
- A supervisor likes the employee and doesn't want them to lose the job
- A faint line gets called differently depending on who's holding the cup

None of that requires bad intent. It's human nature, and it's hard to defend when a result is challenged.

The guidebook covers when in-house testing makes sense, what a compliant in-office setup looks like, and the difference between reading tests by eye and using a digital reader that captures the test image and documents every result the same way, every time.

{{guidebook_button}}

James Ramsey
CEO, Labb
info@labb.com$b$),
('employer-campaign', 'email', 18, 'Last one: put your program in writing', 'A guidebook, a certification, and a partner if you want one.',
$b$Hi {{first_name}},

This is the last email in this series, so I'll keep it short.

The employers with the fewest testing problems have three things in common:

1. A written process everyone follows
2. Trained people running collections and handling results
3. A partner they can call when something goes sideways

The {{guidebook_name}} gives you the first. It's free and you can download it today.

For the second, every Labb guidebook has a matching certification. Your team reads the guidebook, takes the exam online, and earns a certification that shows your program is run by trained staff. That matters when a result is ever questioned.

For the third, Labb and our channel partners work with employers that test in-office or at the clinic. If you want help setting up or cleaning up your program, reply to this email or [request a quote on labb.com]({{quote_url}}).

{{guidebook_button}}

Thanks for reading,

James Ramsey
CEO, Labb
info@labb.com$b$),
('employer-campaign', 'thanks-download', 0, 'Thanks for getting the guidebook', null,
$b$Hi {{first_name}},

Thanks for downloading the {{guidebook_name}}. Here's the link again so it's easy to find: the page always has the current edition.

{{guidebook_button}}

I'll stop the emails here. If you want help setting up or cleaning up your program, just reply.

James Ramsey
CEO, Labb
info@labb.com$b$),
('employer-campaign', 'thanks-quote', 0, 'Thanks for your quote request', null,
$b$Hi {{first_name}},

Thanks for requesting a quote. Someone from Labb will be in touch shortly.

While you wait, the {{guidebook_name}} is worth a look. It covers how results get confirmed, testing in-office versus at the clinic, and running drug and background screening as one program.

{{guidebook_button}}

James Ramsey
CEO, Labb
info@labb.com$b$)
) v(sequence, kind, day, subject, preheader, body)
where not exists (select 1 from sequence_steps where sequence = 'employer-campaign');

-- Runs already in progress: their sends pointed at steps 0 to 4; point them at the new step rows.
-- Two passes (through negative numbers) so no two sends of one run ever share a step number mid-update.
update sequence_sends s set step = -st.id
from sequence_runs r, (select id, row_number() over (order by day, id) - 1 as pos from sequence_steps where sequence = 'employer-campaign' and kind = 'email') st
where r.id = s.run_id and r.sequence = 'employer-campaign' and st.pos = s.step and s.step between 0 and 4;
update sequence_sends s set step = -s.step
from sequence_runs r where r.id = s.run_id and r.sequence = 'employer-campaign' and s.step < 0;
