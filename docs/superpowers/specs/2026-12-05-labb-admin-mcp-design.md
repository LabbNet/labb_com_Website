# labb.com admin MCP server — design

Date: 2026-12-05
Status: implemented 2026-12-14 on branch `admin-mcp` (not merged or deployed). The migration shipped as `137_admin_mcp.sql`, not `018`; see "Changes after the rebase onto main" at the end.

## Intent

Stephen and the Labb team want to run the labb.com admin from inside Claude (Claude app and Claude Code): look up leads and quotes, read analytics, work with customers and CPP partners, and prepare email campaigns, with as much of the existing `/admin` functionality as is safe. Claude should be a second front end to the same admin, not a separate system with its own rules.

## Goals

- One MCP server, hosted by the site itself at `https://labb.com/api/mcp` (Streamable HTTP transport).
- Each teammate adds it once as a custom connector, clicks Connect, signs in with their labb.com admin account. No install, no shared secrets.
- Tools cover what `/admin` does today (list below), plus search/filter/report across that data.
- Every change goes through the same logic as the admin pages and is recorded with the acting admin, in the same audit tables (`lead_events`, `member_events`).

## Non-goals

- A public MCP for outside AI assistants (public kits, drug profiles). Separate project if wanted later.
- New admin features that `/admin` doesn't have. (Search/filter/reporting over existing data is in scope; new business actions are not.)
- Changing the web admin UI.

## Anti-goals (fails even if it works)

- **Claude can send a campaign to a list.** Campaign sending to the CPP or newsletter audience is not exposed at all. Claude may draft, edit, duplicate, preview, review and send a test; a human sends from `/admin/email`. (Decided by Stephen.)
- Claude can grant admin access (promote/demote). Stays web-only.
- Anything deletes a lead, or a change happens without an audit row naming the admin.
- The database is opened to the internet, or a DB password is handed to teammates.
- A non-admin account (member, learner) can connect or call any tool.

## Constraints

- Render Postgres `labb-com-db` has `ipAllowList: []`: only the web service can reach it. Hence the MCP must live inside the Next.js app.
- Next.js 16 App Router, TypeScript (`tsc --noEmit` is the lint), `postgres` driver, Render auto-deploys `main`. Node 22.
- Admin auth today: signed cookie `labb_access` (`lib/session.ts`), DB re-check in `currentMember()` (`lib/auth.ts`), `role = 'admin'` and `status = 'active'` and matching `session_version`. Disabling an admin or bumping `session_version` must also kill their MCP access.
- Admin write logic currently lives in route handlers (`app/api/admin/**/route.ts`, ~650 lines) mixed with form parsing, `sameOrigin()`, flash cookies and redirects. MCP tools cannot call those handlers; the logic has to be shared.
- Migrations are plain SQL files in `db/migrations`, run on start.
- Claude's custom connectors require the MCP authorization flow (OAuth 2.1 + PKCE, with dynamic client registration) for authenticated remote servers.

## Approaches considered

- **A. MCP endpoint inside the site (`/api/mcp`) — chosen.** Reuses admin logic and audit trail, works for the whole team with zero install, deploys with the site. Cost: an OAuth sign-in path for Claude.
- **B. Local stdio MCP talking straight to Postgres.** Would need the DB opened to the internet and its password on every laptop, and bypasses the site's checks and audit log. Rejected.
- **C. Local stdio MCP calling a new admin JSON API.** As safe as A but two codebases and a per-person install. Only better if MCP code had to stay out of the site repo; it doesn't.

## Design

### Sign-in (OAuth 2.1 authorization server built into the site)

- `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server` metadata.
- `POST /api/oauth/register`: dynamic client registration (stores client name + redirect URIs). Redirect URIs are limited to Claude's connector callback(s) and `http://localhost`/`127.0.0.1` (Claude Code). Other MCP clients can't connect. The consent page shows the registered client name and redirect host, not a fixed "Claude".
- `GET /oauth/authorize`: requires a normal labb.com admin session (redirects to existing `/login?next=…` if not signed in), shows a consent page ("Allow Claude to act as <admin> on the labb.com admin?"), issues a short-lived authorization code bound to the PKCE challenge.
- `POST /api/oauth/token`: code exchange (PKCE S256 required) and refresh. Access tokens short-lived (1 h), refresh tokens longer (30 days), both random, stored only as SHA-256 hashes, each bound to member id + `session_version`.
- Every MCP request re-checks the DB like `currentMember()`: active, admin, same `session_version`. So disabling the admin or changing their password revokes Claude too.
- New migration `018_oauth.sql`: `oauth_clients`, `oauth_codes`, `oauth_tokens` (with `revoked_at`, `last_used_at`).
- `/admin/settings` gets a "Connected Claude sessions" list with revoke. (Small web addition; needed so a lost laptop can be cut off.)
- Connect/disconnect and token issue are logged in `member_events`.

### Shared admin services

Move the business logic out of each `app/api/admin/**/route.ts` into `lib/admin/*.ts` functions that take an `actor` (admin member) and plain typed input and return a result or a user-facing error. The route handlers keep form parsing, `sameOrigin()`, flash and redirect, and call the same functions. The MCP tools call the same functions. Behavior of the web admin must not change.

### Tools

Read tools are marked read-only in MCP annotations; write tools are not. All list tools page (limit/cursor) and accept filters.

**Leads**
- `leads_search` (text, status, segment, owner/partner, source/utm, date range, archived) / `lead_get` (full detail, events, linked quotes)
- `lead_set_status`, `lead_add_note`, `lead_set_segment`, `lead_pass_to_partner` (emails the partner, as today), `lead_return`, `lead_archive` / `lead_unarchive`
- No bulk export. List tools cap at a few hundred rows per call. The full CSV export stays in the web admin.

**Quotes** — read only, matching `/admin/quotes` today: `quotes_search`, `quote_get` (items, totals, member/lead).

**Members & CPP partners**
- `members_search`, `member_get` (profile, events, contracts list, quotes)
- `member_create` (role member only), `member_resend_invite`, `member_disable`, `member_enable`, `member_set_cpp_program`
- Invite tools only work by email: if email isn't configured they refuse and point to `/admin/members`. No tool ever returns an invite, setup or reset link (a live account link must not sit in a chat transcript).
- Not exposed: promote/demote, password reset (the web hands the admin a live reset link; stays web), contract upload/delete (file upload is a poor fit; stays web).

**Analytics** — `analytics_summary` (KPIs vs previous period), `analytics_daily`, `analytics_top_pages`, `analytics_entry_pages`, `analytics_breakdown` (referrer, device, browser, os, utm_source, utm_campaign), `analytics_live`, `analytics_signed_in`. Ranges as in `lib/analytics.ts` (7/30/90/365) plus explicit dates if `lib/analytics.ts` allows it cheaply.

**Campaigns (no send)**
- `campaigns_list`, `campaign_get` (incl. rendered HTML via `buildHtml`, text version, audience and recipient count)
- `campaign_save` (create/edit draft: audience, subject, preheader, html, wrap), `campaign_duplicate`, `campaign_delete` (drafts only, as the web allows)
- `campaign_review`: returns the rendered email plus checks (subject/preheader length, missing unsubscribe, broken/relative links, images without alt, plain-text fallback) so Claude can review it
- `campaign_send_test`: sends only to the signed-in admin's own email address
- `audience_counts`
- **No tool sends to an audience.** Server code for the MCP must not import `sendCampaign`.

**Learners & courses, trade shows, CPP pricing, settings** — read and edit tools mirroring `app/api/admin/{learners,courses,trade-shows,pricing,settings}`. Learner enrollment follows the invite rule above (email only, never a link). The settings `test` email (which checks the lead notification list) is not exposed.

### Human confirmation for high-impact changes

These tools never act directly. They validate the input, store a pending action, and return a short summary plus an approval link:

- settings: change lead notification recipients, Quick Test pricing
- `member_create`, `member_resend_invite`, `member_disable`, `member_enable`, `member_set_cpp_program`, learner enrollment
- `lead_pass_to_partner`, `lead_return`
- course edits that change live status or price
- CPP pricing update and delete
- `campaign_delete`

Mechanism (builder's call, chosen because it works in every Claude client regardless of MCP elicitation support):

- Migration `018` adds `admin_pending_actions` (id, actor, tool, input JSON, summary, created, expires in 30 min, decided_at, decision, result).
- The link goes to `/admin/approvals/<id>`. It requires a normal web sign-in as **the same admin** who started it. The page shows exactly what will happen ("Pass lead #123 Jane Doe to Acme Clinic (owner@acme.com); they will be emailed"), with Approve and Cancel buttons (same-origin form post).
- On Approve, the shared service function runs with the stored input. The result shows on the page and is saved on the row. A `pending_action_get` tool lets Claude check the outcome.
- Input is re-validated at approval time (the lead may have changed). Expired or already-decided actions can't run.
- `/admin/approvals` lists open requests. Instant tools (no approval): lead status, note, segment, archive/unarchive; campaign drafts and edits; test send to self; trade-show status; all reads.


Writes record `actor` exactly as the web does, with the detail suffixed "via Claude" so the history shows which channel made the change.

Many web writes have no audit row today (campaign save/duplicate/delete, settings, CPP pricing, courses, trade-show status, learner enrollment). Migration `018` also adds a general `admin_events` table (actor, channel `web`/`claude`, entity type, entity id, action, detail, time). The shared service functions write to it, so the web starts recording these too. That's an addition only: nothing the admin sees changes.

### Errors and limits

- Tool errors return clear messages (e.g. "Choose an active CPP member."), not stack traces.
- Rate limit per token (existing `RateLimiter`), generous for reads, tighter for email-sending tools (invite, reset, pass, test).

## Decided by Stephen

- Approach A.
- Users: Stephen and the team (admins), for leads, quotes, analytics, customers and campaigns, as much admin functionality as possible.
- Claude reviews campaigns but cannot send them.
- High-impact changes need a person to approve them before they happen (option a).
- No bulk lead export through Claude.

## Builder's calls (stated, correctable)

- OAuth with dynamic client registration so it works in both the Claude app and Claude Code.
- Promote/demote and contract upload stay web-only.
- Quotes read-only (matches admin today).
- Invites, password resets and passing a lead to a partner are allowed (single, named recipient, same as web).
- Campaign test sends go only to the acting admin.
- "via Claude" marker in audit detail.
- Password reset is not exposed, and no tool returns account links. Invites only go out by email.
- New `admin_events` audit table, written by both web and Claude.
- Only Claude clients can connect (redirect URIs restricted).
- The settings test email is not exposed.

## Left to the builder

- MCP library choice (official `@modelcontextprotocol/sdk` with a Next route handler, or a thin wrapper) and route layout.
- Exact tool input schemas and pagination shape.
- Token lifetimes within the ranges above; table column details.
- Test approach (the repo has none today; add focused tests for OAuth/PKCE, admin gate, and the "no send" guarantee at minimum).

## Changes after the rebase onto main

The branch was rebased onto a much newer `main` before it was finished. What changed from the design above:

- **Migration number.** All five tables (`admin_events`, `oauth_clients`, `oauth_codes`, `oauth_tokens`, `admin_pending_actions`) are in one additive migration, `db/migrations/137_admin_mcp.sql`. Every `018` above means `137`.
- **The services follow main's behavior.** The shared `lib/admin/*` services were brought up to date with what main's admin routes do now (for example existing-client leads, pass and return clearing the acceptance, CPP fee status). The web admin behaves as on main, apart from the accepted differences below.
- **Terminate is refused for Claude.** `member_set_cpp_program` with status `terminated` returns an error pointing to the member's page in `/admin/members`. On main, terminating disables the member's login and emails them a notice, so it stays web-only. The web form is unchanged.
- **Staff accounts are hidden.** Admin and reader accounts never appear in Claude's output: not in member, learner, quote or trade show reads, not in `analytics_signed_in` (its `staff` option was removed), and a lead's partner is named only while that account is a CPP member. `trade_show_set_status` on a staff-owned request returns "not found".
- **Accepted web differences** (approved, no code change; from the Task 8 fix round, section C):
  1. **Malformed partner id.** Passing a lead with a malformed partner id flashes "Choose an active CPP member." Main returns a 500.
  2. **No CPP edit on staff ids.** The members/cpp `program` form on an admin or reader id redirects to /admin/members and changes nothing. Main would save it, but main's member page 404s those accounts.
  3. **Impossible dates.** An impossible CPP start date (for example 2026-02-30) is refused with "Enter the start date as a full date.", on the member create form and the members/cpp `program` form. Main passes it to Postgres, which fails with a 500. Claude's `leads_search` likewise refuses impossible `from`/`to` dates.
