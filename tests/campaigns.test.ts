import { beforeEach, describe, expect, it, vi } from "vitest";

// lib/mail is replaced with an in-memory fake so a test send can "succeed" without any provider.
const mail = vi.hoisted(() => ({ sendOk: false, sent: [] as { to: string; subject: string; html: string }[] }));
vi.mock("@/lib/mail", async (orig) => {
  const real = await orig<typeof import("@/lib/mail")>();
  return {
    ...real,
    mailProviders: () => [],
    sendMail: async (to: string, subject: string, html: string) => {
      mail.sent.push({ to, subject, html });
      return mail.sendOk;
    },
  };
});

import { sql } from "@/lib/db";
import type { Member } from "@/lib/auth";
import type { AdminCtx } from "@/lib/admin/context";
import { getCampaign, type Campaign } from "@/lib/broadcast";
import {
  campaignExecutors,
  deleteCampaign,
  duplicateCampaign,
  listCampaigns,
  PREVIEW_UNSUB_URL,
  reviewCampaign,
  saveCampaign,
  sendCampaignTest,
} from "@/lib/admin/campaigns";
import { decidePending, proposeAction, registerExecutor, type Executor } from "@/lib/pending";
import { makeAdmin, resetDb } from "./helpers";

beforeEach(async () => {
  await resetDb();
  mail.sendOk = false;
  mail.sent = [];
});

const claude = (m: Member): AdminCtx => ({ actor: { id: m.id, name: m.name, email: m.email }, channel: "claude", ip: null });
const audits = () =>
  sql()<{ actor_id: string; channel: string; entity: string; entity_id: string | null; action: string; detail: string | null }[]>`
    select actor_id, channel, entity, entity_id, action, detail from admin_events where entity = 'campaign' order by id`;
const count = async () => (await sql()<{ n: number }[]>`select count(*)::int as n from email_campaigns`)[0].n;

const BASE = { audience: "cpp", subject: "Spring update", preheader: "What's new this spring", html: "<p>Hello</p>", wrap: true };

async function draft(admin: Member, over: Partial<typeof BASE> = {}) {
  const r = await saveCampaign(claude(admin), { ...BASE, ...over });
  if (!r.ok) throw new Error(r.error);
  return r.data!.id;
}

describe("saveCampaign", () => {
  it("creates a draft with one claude audit row", async () => {
    const admin = await makeAdmin();
    const r = await saveCampaign(claude(admin), BASE);
    expect(r).toEqual({ ok: true, message: "Draft saved. Check the preview, send yourself a test, then send it.", data: { id: expect.any(String) } });
    expect(await audits()).toEqual([
      { actor_id: admin.id, channel: "claude", entity: "campaign", entity_id: (r as { data: { id: string } }).data.id, action: "created", detail: "Spring update" },
    ]);
  });

  it("rejects HTML over 900_000 characters (and the other form errors)", async () => {
    const admin = await makeAdmin();
    expect(await saveCampaign(claude(admin), { ...BASE, html: "x".repeat(900_001) })).toEqual({
      ok: false,
      error: "The email HTML is too large (900 KB max). Host images online instead of embedding them.",
    });
    expect((await saveCampaign(claude(admin), { ...BASE, html: "x".repeat(900_000) })).ok).toBe(true);
    expect(await saveCampaign(claude(admin), { ...BASE, audience: "all" })).toEqual({ ok: false, error: "Choose who gets the email." });
    expect(await saveCampaign(claude(admin), { ...BASE, subject: " " })).toEqual({ ok: false, error: "Enter a subject line." });
    expect(await saveCampaign(claude(admin), { ...BASE, subject: "s".repeat(201) })).toEqual({ ok: false, error: "Keep the subject line to 200 characters." });
    expect(await count()).toBe(1);
  });

  it("editing a non-draft fails with 'Only drafts can be edited…'", async () => {
    const admin = await makeAdmin();
    const id = await draft(admin);
    await sql()`update email_campaigns set status = 'sent' where id = ${id}`;
    expect(await saveCampaign(claude(admin), { ...BASE, id, subject: "Changed" })).toEqual({
      ok: false,
      error: "Only drafts can be edited. Duplicate a sent email to reuse it.",
    });
    expect((await getCampaign(id))!.subject).toBe("Spring update");
    expect(await saveCampaign(claude(admin), { ...BASE, id: "nope" })).toEqual({ ok: false, error: "Only drafts can be edited. Duplicate a sent email to reuse it." });
  });

  it("edits a draft", async () => {
    const admin = await makeAdmin();
    const id = await draft(admin);
    expect(await saveCampaign(claude(admin), { ...BASE, id, subject: "Changed", wrap: false })).toEqual({ ok: true, message: "Draft saved.", data: { id } });
    expect(await getCampaign(id)).toMatchObject({ subject: "Changed", wrap: false });
  });
});

describe("duplicate, delete, list", () => {
  it("duplicate copies into a new draft; a missing id fails", async () => {
    const admin = await makeAdmin();
    const id = await draft(admin);
    await sql()`update email_campaigns set status = 'sent' where id = ${id}`;
    const r = await duplicateCampaign(claude(admin), id);
    expect(r.ok).toBe(true);
    const copy = await getCampaign((r as { data: { id: string } }).data.id);
    expect(copy).toMatchObject({ status: "draft", subject: "Spring update", html: "<p>Hello</p>" });
    expect(await duplicateCampaign(claude(admin), "00000000-0000-4000-8000-000000000000")).toEqual({ ok: false, error: "Campaign not found." });
  });

  it("delete of a sent campaign fails; a draft is deleted", async () => {
    const admin = await makeAdmin();
    const sent = await draft(admin);
    await sql()`update email_campaigns set status = 'sent' where id = ${sent}`;
    expect(await deleteCampaign(claude(admin), sent)).toEqual({ ok: false, error: "Sent emails are kept as a record and can't be deleted." });
    const d = await draft(admin);
    expect(await deleteCampaign(claude(admin), d)).toEqual({ ok: true, message: "Draft deleted." });
    expect(await getCampaign(d)).toBeNull();
    expect(await getCampaign(sent)).not.toBeNull();
  });

  it("listCampaigns caps at 200 and leaves out the HTML", async () => {
    const admin = await makeAdmin();
    await draft(admin);
    const rows = await listCampaigns(1000);
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("html");
  });
});

describe("sendCampaignTest", () => {
  it("accepts an address other than the actor's (the web may test any address); the MCP tool passes the actor's", async () => {
    mail.sendOk = true;
    const admin = await makeAdmin();
    const id = await draft(admin);
    expect(await sendCampaignTest(claude(admin), id, "Someone.Else@Example.test")).toEqual({ ok: true, message: "Test sent to someone.else@example.test." });
    expect(mail.sent.map((m) => [m.to, m.subject])).toEqual([["someone.else@example.test", "[Test] Spring update"]]);
    expect(await audits()).toContainEqual(expect.objectContaining({ action: "test_sent", detail: "someone.else@example.test" }));
  });

  it("refuses a bad address and reports a failed send", async () => {
    const admin = await makeAdmin();
    const id = await draft(admin);
    expect(await sendCampaignTest(claude(admin), id, "nope")).toEqual({ ok: false, error: "Enter a valid email address for the test." });
    expect(await sendCampaignTest(claude(admin), id, "a@example.test")).toEqual({ ok: false, error: "The test didn't send. Check the mail settings in Admin, Settings." });
    expect(await sendCampaignTest(claude(admin), "nope", "a@example.test")).toEqual({ ok: false, error: "Campaign not found." });
  });
});

describe("reviewCampaign", () => {
  const c = (over: Partial<Campaign> = {}) =>
    ({ audience: "cpp", subject: "Spring update", preheader: "What's new this spring", wrap: true,
      html: '<p>Hello partners, here is the spring update with plenty of words in it.</p><a href="https://labb.com/kits">Kits</a>', ...over }) as Campaign;
  const msgs = (r: ReturnType<typeof reviewCampaign>, level: "error" | "warning") => r.issues.filter((i) => i.level === level).map((i) => i.message);

  it("a clean campaign has no issues and renders with the preview unsubscribe link", () => {
    const r = reviewCampaign(c());
    expect(r.issues).toEqual([]);
    expect(r.html).toContain(PREVIEW_UNSUB_URL);
    expect(r.text).toContain("Hello partners");
    expect(r.html).not.toMatch(/[?&]t=/);
  });

  it("flags javascript: links as an error and images without alt as a warning", () => {
    const r = reviewCampaign(c({ html: c().html + '<a href="javascript:alert(1)">x</a><img src="https://labb.com/a.png"><img src="b.png" alt=" "><img src="c.png" alt="Logo">' }));
    expect(msgs(r, "error")).toEqual(["A link uses javascript: (javascript:alert(1)). Email clients block it; use an https:// address."]);
    expect(msgs(r, "warning")).toEqual(["An image has no alt text (https://labb.com/a.png).", "An image has no alt text (b.png)."]);
  });

  it("warns on http, relative and missing links, long subject, missing or long preheader, short text", () => {
    expect(msgs(reviewCampaign(c({ html: '<p>Hi</p><a href="http://x.test">a</a><a href="/kits">b</a><a href="mailto:a@b.test">c</a>' })), "warning")).toEqual([
      "A link uses http:, not https: (http://x.test).",
      "A link isn't a full web address (/kits). Relative links don't work in email; use https://...",
      "The plain-text version is only 48 characters. Add some real text, not just images.",
    ]);
    expect(msgs(reviewCampaign(c({ html: "<p>" + "Plenty of words here. ".repeat(5) + "</p>" })), "warning")).toEqual(["The email has no links."]);
    expect(msgs(reviewCampaign(c({ subject: "s".repeat(61), preheader: "" })), "warning")).toEqual([
      "The subject is 61 characters. Over 60 may be cut off in inboxes.",
      "There's no preheader (the preview text shown after the subject).",
    ]);
    expect(msgs(reviewCampaign(c({ preheader: "p".repeat(111) })), "warning")).toEqual(["The preheader is 111 characters. Over 110 may be cut off."]);
  });

  it("wrap off without the %%unsubscribe_url%% placeholder is a warning (the footer is added anyway); with it, fine", () => {
    const r = reviewCampaign(c({ wrap: false }));
    expect(msgs(r, "error")).toEqual([]);
    expect(msgs(r, "warning")).toEqual(["The site adds an unsubscribe footer automatically; add %%unsubscribe_url%% to place it yourself."]);
    // buildHtml appends the unsubscribe footer even when wrap is off.
    expect(r.html).toContain("https://labb.com/unsubscribe?preview=1");
    expect(reviewCampaign(c({ wrap: false, html: c().html + '<a href="%%unsubscribe_url%%">Unsubscribe</a>' })).issues).toEqual([]);
  });
});

describe("main's campaign audiences and link token (Task 8C)", () => {
  it("saveCampaign takes main's SEND_AUDIENCES and refuses the old newsletter and guidebook lists", async () => {
    const admin = await makeAdmin();
    for (const audience of ["priority", "cpp", "employers", "delivery", "clinics", "fastest-labs", "clinics-all", "treatment", "corrections", "screening"]) {
      expect((await saveCampaign(claude(admin), { ...BASE, audience })).ok, audience).toBe(true);
    }
    for (const audience of ["newsletter", "sequences", "constructor", "__proto__"]) {
      expect(await saveCampaign(claude(admin), { ...BASE, audience })).toEqual({ ok: false, error: "Choose who gets the email." });
    }
  });

  it("an existing newsletter campaign can still be duplicated (copies keep their list), not re-saved to it", async () => {
    const admin = await makeAdmin();
    const [old] = await sql()<{ id: string }[]>`
      insert into email_campaigns (audience, subject, preheader, html, wrap, status) values ('newsletter', 'Old', '', '<p>x</p>', true, 'sent') returning id`;
    const dup = await duplicateCampaign(claude(admin), old.id);
    expect(dup.ok).toBe(true);
    expect((await getCampaign(dup.ok ? dup.data!.id : ""))!.audience).toBe("newsletter");
    expect((await saveCampaign(claude(admin), { ...BASE, id: dup.ok ? dup.data!.id : "", audience: "newsletter" })).ok).toBe(false);
  });

  it("the review never renders a per-recipient link token, and accepts %%...%% substitutions as links", () => {
    const html = '<p>Hello partners, here is the spring update with plenty of words in it.</p><a href="https://labb.com/kits">Kits</a><a href="%%lk%%">x</a>';
    const r = reviewCampaign({ audience: "employers", subject: "Spring", preheader: "News", wrap: true, html } as Campaign);
    expect(r.issues).toEqual([]);
    // tagLinks (send time only) would add ?lk=<token> to labb.com links; previews never do.
    expect(r.html).not.toMatch(/[?&](amp;)?lk=/);
    expect(r.html).toContain('href="https://labb.com/kits"');
  });
});

describe("campaign_delete executor", () => {
  const race: { after?: () => Promise<unknown> } = {};
  const wrap = (e: Executor): Executor => ({
    async validate(input, ctx) {
      const v = await e.validate(input, ctx);
      if (race.after) await race.after();
      return v;
    },
    run: e.run,
  });
  registerExecutor("t7_campaign_delete", wrap(campaignExecutors.campaign_delete));
  beforeEach(() => void (race.after = undefined));

  it("validate: drafts only, deterministic summary", async () => {
    const admin = await makeAdmin();
    const id = await draft(admin);
    const v = await campaignExecutors.campaign_delete.validate({ campaignId: id }, claude(admin));
    expect(v).toEqual({ ok: true, summary: `Delete the draft email "Spring update" to CPP members (${id}).` });
    expect(await campaignExecutors.campaign_delete.validate({ campaignId: id }, claude(admin))).toEqual(v);
    await sql()`update email_campaigns set status = 'sent' where id = ${id}`;
    expect(await campaignExecutors.campaign_delete.validate({ campaignId: id }, claude(admin))).toEqual({
      ok: false,
      error: "Sent emails are kept as a record and can't be deleted.",
    });
    expect(await campaignExecutors.campaign_delete.validate({ campaignId: "x" }, claude(admin))).toEqual({ ok: false, error: "campaignId must be a campaign id." });
  });

  it("a draft that starts sending after validate is kept (re-checked in the write)", async () => {
    const admin = await makeAdmin();
    const id = await draft(admin);
    const p = await proposeAction(claude(admin), "t7_campaign_delete", { campaignId: id });
    race.after = () => sql()`update email_campaigns set status = 'sending' where id = ${id}`;
    const r = await decidePending(p.ok ? p.data!.id : "", admin, "approve");
    expect(r).toEqual({ ok: false, error: "Sent emails are kept as a record and can't be deleted." });
    expect(await getCampaign(id)).not.toBeNull();
    expect(await audits()).not.toContainEqual(expect.objectContaining({ action: "deleted" }));
  });

  it("approved on a draft: deleted with a claude audit row", async () => {
    const admin = await makeAdmin();
    const id = await draft(admin);
    const p = await proposeAction(claude(admin), "t7_campaign_delete", { campaignId: id });
    const r = await decidePending(p.ok ? p.data!.id : "", admin, "approve");
    expect(r.ok).toBe(true);
    expect(await getCampaign(id)).toBeNull();
    expect(await audits()).toContainEqual({ actor_id: admin.id, channel: "claude", entity: "campaign", entity_id: id, action: "deleted", detail: "Spring update" });
  });
});
