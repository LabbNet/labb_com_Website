-- Signed CPP agreements from PandaDoc (exported to Google Drive, PandaDoc Signed Contracts / CPP Agreements, 2026-12-11).
-- Each is matched to a CPP member by the partner signer's email (or, failing that, a unique match on legal name or
-- clinic). Matched members get the agreement on their record as a Google Drive link, and their CPP start date is set
-- to the date of their first signed PandaDoc agreement. Unmatched agreements are listed on the CPP members admin page.

create table if not exists cpp_pandadoc_contracts (
  pandadoc_id      text primary key,
  partner_company  text not null,
  partner_email    text not null,
  signed_on        date not null,
  drive_url        text not null,
  title            text not null,
  size_bytes       integer not null,
  member_id        uuid references members(id) on delete set null,
  matched_by       text
);

-- A contract on file can be a stored file or a link to the signed copy kept elsewhere (Google Drive).
alter table member_contracts add column if not exists external_url text;
alter table member_contracts alter column data drop not null;
do $$ begin
  alter table member_contracts add constraint member_contracts_file_or_link check (data is not null or external_url is not null);
exception when duplicate_object then null; end $$;

insert into cpp_pandadoc_contracts (pandadoc_id, partner_company, partner_email, signed_on, drive_url, title, size_bytes) values
  ('u8UwSQcx9pKQfP5Mjzo5uJ', 'Lab Services of NorCal Inc', 'joseph.ngai@fastestlabs.com', '2026-08-31', 'https://drive.google.com/file/d/1rTjIvC-5j9jwOFV23vH3pbFrHlLNP410/view', '2026-08-31 CPP Agreement - Lab Services of NorCal Inc.pdf', 698436),
  ('7d9CnRB26LoaoVCjnJAbUK', 'Fastest Labs of West', 'lindsay.benesek@fastestlabs.com', '2026-08-31', 'https://drive.google.com/file/d/1Qfq77b_bJkDsqw3vBT6CThzZfvA6re4l/view', '2026-08-31 CPP Agreement - Fastest Labs of West.pdf', 697037),
  ('bHJnnxUMvVbpQ79Bkeyhri', 'Fastest Labs of Tomball', 'matt.salazar@fastestlabs.com', '2026-08-27', 'https://drive.google.com/file/d/1XEpBdEiB3hTwTnOPUVUE-dRD9AiBw9zX/view', '2026-08-27 CPP Agreement - Fastest Labs of Tomball.pdf', 696217),
  ('YfikNMTtuq6bd87h2SiQTi', 'Lab Services of NorCal Inc', 'joseph.ngai@fastestlabs.com', '2026-08-20', 'https://drive.google.com/file/d/1W40tnO6DaDW5qae94Pja6_yo8wgnu4Ld/view', '2026-08-20 CPP Agreement - Lab Services of NorCal Inc.pdf', 697665),
  ('yiwWBhS2XcVvmfKDAnga6Y', 'JJB Solutions LLC', 'bmassoletti@gmail.com', '2026-02-26', 'https://drive.google.com/file/d/11LPDuNpHrbwnLxXEMpwQjNiQqZ328U5n/view', '2026-02-26 CPP Agreement - JJB Solutions LLC.pdf', 697378),
  ('AUNkP7G6GzQRwMAw8catQ7', 'Fastest Labs Solon', 'becca.m@fastestlabs.com', '2026-02-06', 'https://drive.google.com/file/d/1K_GvlOBBC_p-JjdPkHtmCJuUG6lj2wXy/view', '2026-02-06 CPP Agreement - Fastest Labs Solon.pdf', 560377),
  ('Pmee5PTQBcELo2R8VdCTkP', 'NAVI LABS', 'deepak.kaushik@fastestlabs.com', '2026-02-06', 'https://drive.google.com/file/d/1fM6oeKLVuwrhdsLR_D4FeNfxKL0Q7937/view', '2026-02-06 CPP Agreement - NAVI LABS.pdf', 563965),
  ('WSScQnvFU7ypbftUudRXZG', 'Fastest Labs of West', 'pluviose@fastestlabs.com', '2026-02-06', 'https://drive.google.com/file/d/1RJJEgYtZlsjkVEZYEPqT0Mrlt2hQYqfe/view', '2026-02-06 CPP Agreement - Fastest Labs of West.pdf', 562250),
  ('mHsfs9YXn7nxzzLLeR3PC6', 'Piedmont Testing', 'chris.omohundro@fastestlabs.com', '2026-02-05', 'https://drive.google.com/file/d/17jDzAdeOGFSa7Jvyjey9qRyHcEQk80Q9/view', '2026-02-05 CPP Agreement - Piedmont Testing.pdf', 566239),
  ('SpC4wsMHf6QtusZQeWUj9V', 'Fastest Labs NW', 'yaz@fastestlabs.com', '2026-02-20', 'https://drive.google.com/file/d/1r7foQWXOrdjx8cCCISMuKooLr8OXSvs3/view', '2026-02-20 CPP Agreement - Fastest Labs NW.pdf', 699373),
  ('hZKzxK6T8QzbhZG9dnnksE', 'Accurate Lab Testing', 'jamie.welch@fastestlabs.com', '2026-02-05', 'https://drive.google.com/file/d/1DAWnDPXMG-1MP1M8qjypU2ttbW_BAsDP/view', '2026-02-05 CPP Agreement - Accurate Lab Testing.pdf', 559012),
  ('KGzWwJdGYwbYqxJVP5biZ8', 'AlexB Ventures LLC', 'alex.baranov@fastestlabs.com', '2026-02-05', 'https://drive.google.com/file/d/1AiJzkgJjx5HdM3FQjfcCNWFHtIlLQTxK/view', '2026-02-05 CPP Agreement - AlexB Ventures LLC.pdf', 560793),
  ('udVwsM3xuScPaCk89nrvSG', 'MCLabs LLC DBA Fastest', 'miguel.concepcion@fastestlabs.com', '2026-02-05', 'https://drive.google.com/file/d/14Bs8q8aekVq9mCi4qVlcTZgwPGtVJIaG/view', '2026-02-05 CPP Agreement - MCLabs LLC DBA Fastest.pdf', 566396),
  ('VAowHVTRytbJGvCs6f7EU7', 'Boise River', 'brian.k@fastestlabs.com', '2026-02-04', 'https://drive.google.com/file/d/1dJEzVbfgC19Ae5wTV2miQLIrnf_zXq1a/view', '2026-02-04 CPP Agreement - Boise River.pdf', 560836),
  ('d5jxUQkDtqbzsLmGdo9dUM', 'T and T Enterprises', 'sarah.olson@fastestlabs.com', '2026-02-03', 'https://drive.google.com/file/d/1dBMSh0ssKG5wx2GXcG7ocb5ncY3zKVoB/view', '2026-02-03 CPP Agreement - T and T Enterprises.pdf', 560710),
  ('WDFNy8XrbJDDAGyMWhFZbZ', 'Fastest Labs of Saint Paul', 'jamison.k@fastestlabs.com', '2026-02-03', 'https://drive.google.com/file/d/1v_J_Ng6vgFZlt8uYP0yrMR-xZXyvD3z4/view', '2026-02-03 CPP Agreement - Fastest Labs of Saint Paul.pdf', 560564),
  ('SPjc2GBqH6SNUd2KsdfPu8', 'NAVI LABS', 'deepak.kaushik@fastestlabs.com', '2026-02-26', 'https://drive.google.com/file/d/1NSoS-hrigW3p6_yGd1gk1BoKXJNHWA_j/view', '2026-02-26 CPP Agreement - NAVI LABS.pdf', 695726),
  ('s5TXqkUxnn4D7AxVGSYA9B', 'PRU-LEW', 'brian.p@fastestlabs.com', '2026-02-03', 'https://drive.google.com/file/d/11bCch059za2ewAgkhh3mmzps236gBwiO/view', '2026-02-03 CPP Agreement - PRU-LEW.pdf', 558682),
  ('BXhAPRgAYQubXbM5kgCQXK', 'URMRK Labs LLC', 'saadman.khan@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/1O8ffzAJzxbfc-xGC82ZaN1lFrrg-dOA0/view', '2026-01-28 CPP Agreement - URMRK Labs LLC.pdf', 562003),
  ('sL6aBdUzezJLVccy2nGS9n', 'R and S Lab Holdings', 'tony.rittenberry@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/1eV7jCYP1tqOoX5jNPR-o45pma8iTksCm/view', '2026-01-28 CPP Agreement - R and S Lab Holdings.pdf', 569496),
  ('JUDPt6oVXkZAKSSdNBic8n', 'Give Him Six Inc', 'cox@fastestlabs.com', '2026-01-23', 'https://drive.google.com/file/d/1_DZ9c753IAlB8arNP1mJCCUS_hAFlMXu/view', '2026-01-23 CPP Agreement - Give Him Six Inc.pdf', 559154),
  ('Cxa4wcQ5BjU8fKNU9C4HiJ', 'Fastest Labs of Glendale', 'angela.q@fastestlabs.com', '2026-01-22', 'https://drive.google.com/file/d/16F-MH13PbLkiEBMoirfXAnaijpRyf6Rh/view', '2026-01-22 CPP Agreement - Fastest Labs of Glendale.pdf', 630235),
  ('d6MFHdDAhWYahHrTNSXUMn', 'Brookside LLC', 'jeri.burt@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/1O3gtT3Fu1mhCYD0daiO-LQb62_jrE1fA/view', '2026-01-28 CPP Agreement - Brookside LLC.pdf', 559356),
  ('ptwFKLz3QDXZ27FbjS2y8b', 'Brookside llc', 'jeri.burt@fastestlabs.com', '2026-02-03', 'https://drive.google.com/file/d/1QaPyRNEaKZY-ZiJNTcEx6goYhGhIMKKv/view', '2026-02-03 CPP Agreement - Brookside llc.pdf', 561254),
  ('eRfZS9xQS9aKS99eRuYDWG', 'XOP Labs', 'gregg.hecker@fastestlabs.com', '2026-02-13', 'https://drive.google.com/file/d/1mfJO6k60kLS0a5RszNYyYsfBg3ltsA6i/view', '2026-02-13 CPP Agreement - XOP Labs.pdf', 697226),
  ('2vJVTgjfmAUGJJHRUUU2PS', 'GOLDSTREAM INC', 'ken.baker@fastestlabs.com', '2026-01-20', 'https://drive.google.com/file/d/1BNHzGocSXKuh_uxKbeac-QaaqA7XdCD1/view', '2026-01-20 CPP Agreement - GOLDSTREAM INC.pdf', 557971),
  ('9iDRoMGrp4VdbsevwrTkTo', 'Wors Group Wayne', 'dcwors@fastestlabs.com', '2026-02-03', 'https://drive.google.com/file/d/19rD-YeyV_m1yRYImWaz65PqqpM4KVtUf/view', '2026-02-03 CPP Agreement - Wors Group Wayne.pdf', 559173),
  ('8YuovUmeoam4JNZoWJzCJE', 'Foster Labs Inc', 'nathan.foster@fastestlabs.com', '2026-01-20', 'https://drive.google.com/file/d/1T3B6I6y9ltQfqRA6OYkjZtEEn0fOOBXi/view', '2026-01-20 CPP Agreement - Foster Labs Inc.pdf', 563996),
  ('N5TYWbMndodCrbC9Xud9gh', 'Fastest Labs of Memphis', 'james.r@fastestlabs.com', '2026-01-20', 'https://drive.google.com/file/d/1eFtUljo94k5jHDs3EZpYLY6Q0B46jqv9/view', '2026-01-20 CPP Agreement - Fastest Labs of Memphis.pdf', 559784),
  ('8MAzK9t9HyChF7xfYjSUNo', 'MMRGE Inc Fastest Labs', 'moon@fastestlabs.com', '2026-01-30', 'https://drive.google.com/file/d/1aS5xW_E-tD-Qx2J9ooHe3nGwew_dqH-3/view', '2026-01-30 CPP Agreement - MMRGE Inc Fastest Labs.pdf', 561278),
  ('9HnRosnp2qbFi4MwgRyg7N', 'Walben llc dba FastestLabs', 'walben@fastestlabs.com', '2026-01-21', 'https://drive.google.com/file/d/1X7ExLnIkIwKxIFIyNqb2I6h2HHd_BbR8/view', '2026-01-21 CPP Agreement - Walben llc dba FastestLabs.pdf', 566117),
  ('ZNDULbxQTzbhVqnuFFuT2W', 'Freedom Lab LLC Fastest', 'penny.england@fastestlabs.com', '2026-02-06', 'https://drive.google.com/file/d/1_MDt2FbFBl72qVZxSDxrttS2FjSUsvWl/view', '2026-02-06 CPP Agreement - Freedom Lab LLC Fastest.pdf', 563594),
  ('PKiCQARtQ3YaChH8SqkbJh', 'Freedom Lab LLC', 'penny.england@fastestlabs.com', '2026-02-06', 'https://drive.google.com/file/d/1rVp2iQRT7X5MaRlVjeDBlkLIXtWhNzK6/view', '2026-02-06 CPP Agreement - Freedom Lab LLC.pdf', 565308),
  ('Z7HhnmgjBeYjGSxfuRDqF2', 'Freedom Lab LLC', 'penny.england@fastestlabs.com', '2026-01-23', 'https://drive.google.com/file/d/1fePBpk4KsDg3xuqNDTglfrWb3cs3Mrns/view', '2026-01-23 CPP Agreement - Freedom Lab LLC.pdf', 564939),
  ('uEdapfZ6PKPNVrBXc2URAa', 'Fastest Labs of South', 'james.r@fastestlabs.com', '2026-01-21', 'https://drive.google.com/file/d/1iPDLfc2b2inQ3n4TmUiTuiowm_6E0WnJ/view', '2026-01-21 CPP Agreement - Fastest Labs of South.pdf', 562091),
  ('g7J9hjM93ZrQMGTBuTZjRE', 'Crawford Cash Testing', 'eric.cash@fastestlabs.com', '2026-01-19', 'https://drive.google.com/file/d/1afDWoOPomIm5Z-unPEf14X1OXEBBNj0D/view', '2026-01-19 CPP Agreement - Crawford Cash Testing.pdf', 566374),
  ('BSpgWqk5rpHaW62gZiUpNC', 'Fastest Legacy LLC', 'danielle.mcnichol@fastestlabs.com', '2026-01-17', 'https://drive.google.com/file/d/1Pu7aM3eNXpaifrywI298WuE6qglQnNXl/view', '2026-01-17 CPP Agreement - Fastest Legacy LLC.pdf', 562070),
  ('4Rxpo998dRqg7RiqxdthqD', 'Ryan Murphey', 'ryan.murphey@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/19LJwTO8Y7OY_XMfSpmHSVUquPao5cH4Y/view', '2026-01-28 CPP Agreement - Ryan Murphey.pdf', 559726),
  ('z7HMhudW7uwkhk6qyx7bzU', 'Accurate Lab Testing LLC', 'jamie.welch@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/1sUGKSSoZMFUM6ax4lveUzxITcxda-oP3/view', '2026-01-16 CPP Agreement - Accurate Lab Testing LLC.pdf', 561037),
  ('PDTkRPHmXdYui9oHUDfhGX', 'Crawford Cash Testing', 'eric.cash@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/1hHFRGdzrfBauyy4vcxG9fPO1xDTBN0D8/view', '2026-01-16 CPP Agreement - Crawford Cash Testing.pdf', 564567),
  ('HkberhRNapUR5GwwFCiyMf', 'G Six Corporations', 'glotzbach@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/14IqYTquAYXb2u3Ct5XzhJqdr2sDKLG5q/view', '2026-01-16 CPP Agreement - G Six Corporations.pdf', 567778),
  ('pEq88wzkgUpapnuvEasdNZ', 'TJ Lab Testing LLC', 'tristan.courtney@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/1WuLvrWOGwWytP1ixggbY4Pe7st9np9TG/view', '2026-01-28 CPP Agreement - TJ Lab Testing LLC.pdf', 560643),
  ('5cMsZm26EnaWcRfEW44DdK', 'NIDB HOLDINGS', 'nicholas.barnes@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/1uN4o3qzZvbPZB6bHOp8kqTicCQUgaWqJ/view', '2026-01-28 CPP Agreement - NIDB HOLDINGS.pdf', 563602),
  ('L6KjdbF3NTYHs2uSSxzvrL', 'KLM Solutions LLC', 'southbaltimore@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/1_TOnlUF7-kjJZOsdqBKWOm5BCa3UgY5Z/view', '2026-01-16 CPP Agreement - KLM Solutions LLC.pdf', 562992),
  ('wDy7K7sPwYcomYZdMAJi6L', 'Fastest Labs The', 'don@fastestlabs.com', '2026-01-30', 'https://drive.google.com/file/d/1FCsJEGwSu0IUnP4E7vr4bDEnfwsHPUiy/view', '2026-01-30 CPP Agreement - Fastest Labs The.pdf', 561166),
  ('svJFFJ2aLUfUZ6n325EUnA', 'Give Him Six Inc', 'cox@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/1uNZbskAdZx5pX7fgYDSolFQkM7tf26nY/view', '2026-01-28 CPP Agreement - Give Him Six Inc.pdf', 556764),
  ('wirBf9qvD7CkbLrc78F6sg', 'StatMed Analysis', 'williams.tylerjl@gmail.com', '2026-01-16', 'https://drive.google.com/file/d/1dnXPv1KddkMkCwhyclMuJhTpCnTQ7AKR/view', '2026-01-16 CPP Agreement - StatMed Analysis.pdf', 561984),
  ('GBVwQCciLDjRDUfbAzaYqd', 'Taramar Diagnostics LLC', 'marvin.spears@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/1HeaHC4m2VcZpx6sdPeKHENd-dckBRczo/view', '2026-01-16 CPP Agreement - Taramar Diagnostics LLC.pdf', 560218),
  ('LQ3YckEtURtAFzL8gNMPaE', 'Test Best', 'doug.dickstein@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/1shI6VZQ3CgfRLgMVe7cdrBhcIFOA9Bmj/view', '2026-01-16 CPP Agreement - Test Best.pdf', 563760),
  ('qfuVHBQpEJ5rbPxW4QC4ZZ', 'Lab Services Of NorCal Inc', 'joseph.ngai@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/10lY-j1ojD1bYbbYQdvDaH7nq6PjEIvvB/view', '2026-01-16 CPP Agreement - Lab Services Of NorCal Inc.pdf', 561029),
  ('Siz9BekH3BbntNdGNmnPBi', 'Fastest Labs of NW', 'zeeshan.t@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/1EaXENNMvqM0zw1nCfkRX_pj4bGLsGr0G/view', '2026-01-28 CPP Agreement - Fastest Labs of NW.pdf', 561347),
  ('dqqHoUrpM5gmXG3u4hGPCg', 'Certiva LLC Fastest Labs', 'gwcadmin@fastestlabs.com', '2026-01-19', 'https://drive.google.com/file/d/1tGyUMaN5AQukhRoC6cpjmzWnFQkSo-PA/view', '2026-01-19 CPP Agreement - Certiva LLC Fastest Labs.pdf', 565647),
  ('bb7mtfQNJaq6cok6gcQKwn', 'G Six Corporation', 'glotzbach@fastestlabs.com', '2026-02-03', 'https://drive.google.com/file/d/1l_NUBk0NNs-qVFalxtU3UJlBCNAp9iwj/view', '2026-02-03 CPP Agreement - G Six Corporation.pdf', 569197),
  ('dFKSeYxn7WSzqv7tJL9WvM', 'Quinn Labs LLC', 'eric.b@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/1lDTg0dyn-m-hZ-5czhgKaOHGk6TmYOyv/view', '2026-01-28 CPP Agreement - Quinn Labs LLC.pdf', 558773),
  ('SMTzhimUPmKKDzPPmit3vn', 'Walben LLC', 'walben@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/10Fh-ggrEeNIafnbEMHjVvuzWTtSML3iN/view', '2026-01-16 CPP Agreement - Walben LLC.pdf', 565350),
  ('BCBiBoWoaXtEC9wdULGHG6', 'H Labs LLC', 'john.hackett@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/1oclyRCEpivyqiWcMN2G6VAhGnH0mub7t/view', '2026-01-28 CPP Agreement - H Labs LLC.pdf', 556414),
  ('WKgu2Bcr6ZnN65xXqkhe8L', 'Rise Med Labs LLC', 'charlie.reeves@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/1Xq1IxWzz8LhbKLoq9eqheOoF5G02ITn6/view', '2026-01-16 CPP Agreement - Rise Med Labs LLC.pdf', 569379),
  ('iqNWmfqMsQVZR9i6eiiPvN', 'Daiseikou', 'randy.sotowa@fastestlabs.com', '2026-02-05', 'https://drive.google.com/file/d/1zUkPHgWkN7ghh5foidD_ls1nRXMPQwvo/view', '2026-02-05 CPP Agreement - Daiseikou.pdf', 565460),
  ('4JGw3csBAG5aSZF7MnMaYE', 'SDC LLC', 'james.d@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/1WrSH3FNoYV-vAiKlBtDbPRmNT_-n5Nv8/view', '2026-01-16 CPP Agreement - SDC LLC.pdf', 556845),
  ('JQem8d39oPGhfR7q9ME4CY', 'SDC Ventures', 'james.d@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/1jm6ZzrZgb9T-rrKwwAAjPvso5b1Xz98D/view', '2026-01-28 CPP Agreement - SDC Ventures.pdf', 557749),
  ('RbjjJfoczis8DcK8iZCQqE', 'MCLabs LLC DBA Fastest', 'miguel.concepcion@fastestlabs.com', '2026-02-05', 'https://drive.google.com/file/d/1818EihhOH-xmbdY2TlpplG8jZJ7_4ure/view', '2026-02-05 CPP Agreement - MCLabs LLC DBA Fastest.pdf', 569168),
  ('QVFq9RdKbRXZpqmc8ykv6J', 'Fastest Labs of Rancho', 'chad.najjar@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/19g3r9FLYzpH4vO9NccFLXkSF-XZ2svFL/view', '2026-01-16 CPP Agreement - Fastest Labs of Rancho.pdf', 566732),
  ('vBTM8w27dypAznEuMYWbrW', 'Quick Labs', 'mark.tyree@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/1UDyvvVejYyuohXhGnUyCeIjVy-2xFwNs/view', '2026-01-28 CPP Agreement - Quick Labs.pdf', 560261),
  ('w6ygohmJu95rURnGx7tEsh', 'StewMac Holdings', 'john.mclellan@fastestlabs.com', '2026-01-28', 'https://drive.google.com/file/d/1yW58muv_VfGywELx17X9I-6S5AnpCBou/view', '2026-01-28 CPP Agreement - StewMac Holdings.pdf', 564863),
  ('jXSuqbQitTbW88ERZJSprG', 'Fastest Labs of Mesquite', 'sn.long@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/1ELHN5P5MYINF9JwQQ4-3G5RZ6gmxgEZF/view', '2026-01-16 CPP Agreement - Fastest Labs of Mesquite.pdf', 559590),
  ('eZBVXE9iQYUV4qmx7jujzB', 'SC Solutions', 'spencer.d@fastestlabs.com', '2026-01-16', 'https://drive.google.com/file/d/1UJbnlDxFkEd8jvNcpdUgi3F_5hALAqFK/view', '2026-01-16 CPP Agreement - SC Solutions.pdf', 562023)
on conflict (pandadoc_id) do nothing;

-- 1. Signer email = member email.
update cpp_pandadoc_contracts p set member_id = m.id, matched_by = 'email'
from members m
where p.member_id is null and m.role = 'member' and lower(trim(m.email)) = lower(p.partner_email);

-- 2. Company name = member legal name or clinic, only where exactly one member matches.
with norm as (
  select id, regexp_replace(lower(coalesce(legal_name, '')), '[^a-z0-9]', '', 'g') as ln,
             regexp_replace(lower(coalesce(clinic, '')), '[^a-z0-9]', '', 'g') as cl
  from members where role = 'member'
), cand as (
  select p.pandadoc_id, n.id
  from cpp_pandadoc_contracts p join norm n
    on regexp_replace(lower(p.partner_company), '[^a-z0-9]', '', 'g') in (n.ln, n.cl)
  where p.member_id is null and length(regexp_replace(lower(p.partner_company), '[^a-z0-9]', '', 'g')) >= 4
), uniq as (
  select pandadoc_id, min(id::text)::uuid as id from cand group by pandadoc_id having count(distinct id) = 1
)
update cpp_pandadoc_contracts p set member_id = u.id, matched_by = 'company'
from uniq u where p.pandadoc_id = u.pandadoc_id;

-- Put each matched agreement on the member's record (once).
insert into member_contracts (member_id, filename, content_type, size_bytes, data, external_url, note, uploaded_at)
select p.member_id, p.title, 'application/pdf', p.size_bytes, null, p.drive_url,
       'Signed in PandaDoc on ' || to_char(p.signed_on, 'FMMonth FMDD, YYYY') || ' · Google Drive', p.signed_on::timestamptz + interval '12 hours'
from cpp_pandadoc_contracts p
where p.member_id is not null
  and not exists (select 1 from member_contracts c where c.member_id = p.member_id and c.external_url = p.drive_url);

-- CPP start date = first signed PandaDoc agreement.
with first_signed as (
  select member_id, min(signed_on) as d from cpp_pandadoc_contracts where member_id is not null group by member_id
), changed as (
  update members m set cpp_start_date = f.d
  from first_signed f where m.id = f.member_id and m.cpp_start_date is distinct from f.d
  returning m.id, f.d
)
insert into member_events (member_id, event, detail)
select id, 'cpp_start_date', 'Set to ' || to_char(d, 'FMMonth FMDD, YYYY') || ' from the signed PandaDoc agreement' from changed;

insert into member_events (member_id, event, detail)
select member_id, 'contract_pandadoc', count(*) || ' signed PandaDoc agreement(s) linked from Google Drive'
from cpp_pandadoc_contracts where member_id is not null group by member_id;

do $mig$
declare a int; b int; c int;
begin
  select count(*) filter (where member_id is not null), count(*) filter (where member_id is null), count(distinct member_id) into a, b, c from cpp_pandadoc_contracts;
  raise notice '[117] PandaDoc CPP agreements: % matched to % members, % unmatched', a, c, b;
end $mig$;
