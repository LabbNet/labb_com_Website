-- labb.com FAQ (/faq), edited in Admin > Content > FAQ. Seeded from the FAQ answers already on the site's pages.
create table if not exists site_faqs (
  id serial primary key,
  section text not null,
  question text not null,
  answer text not null,
  sort int not null default 0,
  published boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into site_faqs (section, question, answer, sort)
select * from (values
('about', 'What is Labb?', 'Labb (Ramsey Diagnostics Corporation d/b/a Labb) builds drug testing software, digital rapid test kits and training for employers, clinics and collection sites, TPAs, treatment programs and corrections agencies. Our patented Labb Station reader turns a phone or tablet into an objective rapid test reader.', 0),
('about', 'Who does Labb work with?', 'Employers that test in-house or through clinics, collection sites and occupational health clinics, TPAs, treatment and recovery programs, and probation, parole and corrections departments. Individuals can order a test through [Quick Test](/quick-test).', 10),
('about', 'Does Labb handle DOT testing?', 'Labb rapid kits are for company (non-DOT) testing. Labb also offers lab-based testing, so regulated (DOT) and non-regulated employees can run through one program.', 20),
('about', 'How do I get pricing?', 'Pricing depends on your program, your volume and the services you use. [Request a quote](/get-a-quote) and a Labb specialist will put one together for you.', 30),
('about', 'How do I reach Labb?', 'Call (877) 868-9967 or email info@labb.com. For a quick answer to a drug testing question, use [Ask Labb](/ask).', 40),
('platforms', 'Which platform is right for me?', 'If you conduct tests, start with [Labb Station](/labb-station). If you sell and deliver testing and want to grow, choose [LabbHR](/labbhr). If you run a probation, parole or corrections department, choose [LabbPO](/labbpo).', 50),
('platforms', 'How is Labb Station different from LabbHR?', 'Labb Station runs the test: objective reads, documentation, Flex Testing and lab ordering. LabbHR runs the business: sales, marketing, contracting and accounting, plus everything in Labb Station, expanded connectivity and access to One by Labb. [Compare them](/compare).', 60),
('platforms', 'Do we need to buy hardware?', 'No. Most teams read with the phones or tablets they already have. Devices used for results should be secured with a compliant mobile device management (MDM) system.', 70),
('platforms', 'Who can get a Labb Station account?', 'Accounts are open to professional drug testing facilities, clinics, occupational health providers and in-house programs running at least 25 tests a month.', 80),
('platforms', 'Is LabbHR available now?', 'LabbHR is in beta. [Join the beta](/labbhr) and a Labb specialist will set up your access and help decide which features roll out first.', 90),
('platforms', 'How long does LabbPO take to go live?', 'LabbPO is configured to each department after a business analysis. A typical deployment takes about 30 days.', 100),
('kits', 'What devices does Labb Station read?', 'Labb Station reads Labb UA Series urine eTest Cups, OR Series oral fluid eTest Swabs and OraFlo oral fluid devices. See every kit on [Test kits](/test-kits).', 110),
('kits', 'Which urine cup should we choose?', 'Many employers use the UA:06B or UA:13A for pre-employment and the UA:16C for a DOT look-alike company screen. Forensic programs often choose the UA:18C or UA:23A.', 120),
('kits', 'Can we build panels for each client?', 'Yes. Flex Testing lets you remove any drug from a stocked panel to fit each client, and omitted drugs are not recorded or reported.', 130),
('kits', 'Do we still need a lab?', 'Only for non-negative screens. A rapid screen is preliminary, so every non-negative is sent for lab confirmation and medical review with one button, and Labb handles the connection.', 140),
('kits', 'How long do urine and oral fluid tests detect drugs?', 'Urine: most drugs are detectable for one to several days, and marijuana can be detected longer in frequent users. Oral fluid generally shows recent use, from minutes after use up to about one to three days depending on the drug. Learn more about [urine](/urine-drug-testing) and [oral fluid](/oral-fluid-drug-testing) testing.', 150),
('kits', 'What is a specimen validity test (SVT)?', 'Validity pads check whether the sample is real, undiluted urine. If any pad is abnormal, the drug strips are not read and the program follows its policy for a recollection.', 160),
('kits', 'What does the electronic chain of custody (eCCF) cover?', 'The Labb eCCF covers rapid urine, rapid oral fluid and non-regulated lab testing. DOT and other federally regulated collections use a paper chain of custody.', 170),
('employers', 'Who on my team can collect?', 'Any employee you choose, once they complete Labb''s training documents and online certification. Most employers train two or more people per site so testing never waits on one person. See [in-house testing](/employers/in-house).', 180),
('employers', 'Can we mix in-house testing and clinics?', 'Yes. Many employers test in-house at their main sites and use clinics for remote locations or after hours. It stays one program.', 190),
('employers', 'How do I find clinics near my locations?', 'Send your locations through the form on [clinic testing](/employers/clinic). Labb matches them with clinics in its Channel Partner Program and sets up the program for you.', 200),
('employers', 'Can employees get a background check or physical at the same visit?', 'Many Labb clinics offer background checks, physicals and other services alongside drug testing. Tell us what you need and we''ll match clinics that offer it.', 210),
('training', 'What format is Labb training?', 'Labb training is written guidebooks (PDF), each paired with an online certification exam. There are no videos to sit through, so your team can learn at its own pace. See [Training](/training).', 220),
('training', 'How does certification work?', 'Each [certification](/certifications) is a paid online course built on Labb''s written training documents. Every chapter ends with an exam; you need about 85% on each chapter exam to pass and open the next. Certifications are valid for one year.', 230),
('training', 'Is any of this DOT training?', 'No. Labb guidebooks and certifications cover company (non-DOT) testing. They do not qualify anyone to perform a DOT or other regulated collection or alcohol test.', 240),
('quick-test', 'What does a Quick Test cost?', 'Three parts: the price of the test kit for the drugs you choose, shipping (overnight, second day or ground), and a proctoring fee at home or a collection fee at a clinic. You see the full price before you pay. [Start a Quick Test](/quick-test).', 250),
('quick-test', 'Can I choose which drugs to test for?', 'Yes. Pick a standard or expanded panel, or build a custom panel drug by drug. The price updates as you add drugs.', 260),
('quick-test', 'What is the difference between observed and non-observed?', 'At home, an observed test means a Labb proctor watches the collection by video. Non-observed tests are completed on your own, with the proctor guiding the steps.', 270),
('quick-test', 'Who receives the report?', 'It depends on the reason for the test and the drugs tested. Labb confirms who can receive your report before your test is sent.', 280),
('cpp', 'What is the Channel Partner Program?', 'A membership for drug testing clinics and collection sites that want to grow with Labb: sales and marketing resources, Labb guidebooks and employer accounts matched by fit. [Learn about the CPP](/channel-partner-program).', 290),
('cpp', 'What does CPP membership cost?', 'Membership is $60 a month per member. It includes sales and marketing resources, free brochures and banners for one sponsored trade show (Labb contributes up to $450) and inclusion in select email marketing and lead generation programs.', 300),
('cpp', 'Are there territories?', 'No. The CPP has no assigned geographic territories, and accounts are matched by fit with the employer''s needs. Labb will use best efforts to respect clinic territories when possible.', 310),
('cpp', 'Am I committed when I apply?', 'No. Applying only starts the conversation. Membership begins when both you and Labb sign the agreement.', 320),
('ask', 'What is Ask Labb?', 'A free place to ask day-to-day drug testing and background screening questions. Answers found in the Labb guidebooks or on labb.com appear right away and are emailed to you; anything else is answered by the Labb team. [Ask Labb](/ask).', 330),
('ask', 'What is The Labb Report?', 'Labb''s email update for employers, clinics, treatment programs and corrections: new guidebooks, articles and drug testing changes that affect your program. Sign up at the bottom of any page and unsubscribe any time.', 340)
) v(section, question, answer, sort)
where not exists (select 1 from site_faqs);
