# labb.com

The Labb public website, CPP member portal, Labb Learning courses and admin, built with Next.js (App Router) and TypeScript.

- **Hosting:** Render web service `labb_com_Website` (Ohio). Every push to `main` deploys automatically.
- **Database:** Render Postgres. Plain SQL migrations in `db/migrations` run on start (`scripts/migrate.mjs`).
- **Email:** SendGrid first, then Google Workspace SMTP, then Resend, whichever keys are set. Mail is sent from `info@mail.labb.com` (authenticated in SendGrid) with replies to `info@labb.com`.
- **Payments:** Stripe Checkout for courses and Quick Test, fulfilled by `/api/stripe/webhook`.
- **Files:** guidebooks, drug profiles, member files and courses live in `private/` and are served only through signed-in or lead-gated routes, never from `public/`.

## Run locally

```bash
npm install
DATABASE_URL=postgres://... SESSION_SECRET=<32+ random chars> npm run dev
npm run create-admin      # first admin account
npm run lint              # TypeScript check
TEST_DATABASE_URL=postgres://labb:labbtest@127.0.0.1:55433/labb_lc_test npm test   # vitest; local throwaway Postgres only (tests/dbGuard.ts)
```

## Environment (Render dashboard)

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection |
| `SESSION_SECRET` | Signs the session cookie and lead tokens |
| `NEXT_PUBLIC_SITE_URL` | `https://labb.com` in production. Canonical tags, sitemap and email links use it |
| `NEXT_PUBLIC_NOINDEX` | `true` blocks indexing everywhere. Leave unset or `false`: only the labb.com host is ever indexed, other hosts get `noindex` automatically |
| `SENDGRID_API_KEY` | Email (or `SMTP_USER`/`SMTP_PASS`, or `RESEND_API_KEY`) |
| `MAIL_FROM`, `LEAD_FROM_EMAIL`, `MAIL_REPLY_TO` | Sender and reply-to overrides |
| `LEAD_TO_EMAIL`, `CPP_LEAD_TO_EMAIL` | Where new leads are sent |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Payments. The webhook must send `checkout.session.completed` and `checkout.session.async_payment_succeeded` |
| `FREDDY_PRICE_LIST_SECRET` | Shared secret (32+ chars) Freddy sends in `X-Labb-Price-List-Secret` to read the active quote price list at `GET /api/freddy/price-items`. Unset or short: the route returns 503. Use it on this link only |
| `LEAD_TO_CLIENT` | `on` turns on the lead-to-client flow: a card-paid Labb quote saves its card at signing (nothing charged), picks a start date and is handed to Freddy on that date. Also needs Stripe, `FREDDY_API_BASE_URL` and `FREDDY_ONBOARDING_SECRET`. Off by default; quotes signed while off keep the Checkout flow |
| `FREDDY_API_BASE_URL` | Freddy's API base URL for the onboarding handover (`POST /api/v1/onboarding/handover`). `https:` only (`http:` allowed for localhost) |
| `FREDDY_ONBOARDING_SECRET` | Shared secret (32+ chars) sent to Freddy in `X-Labb-Onboarding-Secret` with each handover. Use it on this link only |
| `SHOW_GRAPHIC_SLOTS` | `1` shows labeled placeholders where a graphic file is missing (drafts only) |

## Layout

- `app/`: pages and API routes. Routes follow one pattern: sign-in check, same-origin check, validate, write, redirect with `go()`.
- `lib/`: data and server logic (`kits`, `drugProfiles`, `resources`, `courses`, `leads`, `mail`, `http`).
- `lib/http.ts`: shared request helpers: `go()` and `safePath()` (same-site redirects only), `clientIp()` and `RateLimiter`.
- `content/`: generated content (drug profiles, news articles).
- `redirects.ts`: every old Shopify URL mapped to its new page.

## Admin MCP for Claude

### What it is

Labb admins can use the labb.com admin from inside Claude. Claude can look up leads, quotes and members, read analytics, and draft and review email campaigns. It uses the same rules and the same audit history as `/admin`.

Tools, grouped by area:

- **Leads:** `leads_search`, `lead_get`, `lead_set_status`, `lead_add_note`, `lead_set_segment`, `lead_archive`, `lead_unarchive`, `partners_list`, `lead_pass_to_partner`, `lead_return`
- **Quotes (read only):** `quotes_search`, `quote_get`
- **Members and CPP partners:** `members_search`, `member_get`, `member_create`, `member_resend_invite`, `member_disable`, `member_enable`, `member_set_cpp_program`
- **Analytics:** `analytics_summary`, `analytics_daily`, `analytics_top_pages`, `analytics_entry_pages`, `analytics_breakdown`, `analytics_live`, `analytics_signed_in`
- **Campaigns (no sending to a list):** `campaigns_list`, `campaign_get`, `campaign_review`, `campaign_save`, `campaign_duplicate`, `campaign_send_test`, `audience_counts`, `campaign_delete`
- **Courses, learners, pricing, trade shows and settings:** `courses_list`, `course_update`, `learners_list`, `learner_enroll`, `price_items_list`, `price_item_save`, `price_item_delete`, `trade_shows_list`, `trade_show_set_status`, `settings_get`, `settings_set_notify_emails`, `settings_set_qt_pricing`
- **Approvals:** `pending_action_get` (did a requested change get approved?)

List tools return at most 200 rows per call.

### Connecting

The connector URL is exactly `https://labb.com/api/mcp`.

**Claude app:**
1. Go to Settings → Connectors → Add custom connector.
2. Name it (for example "Labb admin") and paste `https://labb.com/api/mcp`.
3. Click Connect. A labb.com page opens. Sign in with your admin account if asked, then click Allow.

**Claude Code:**
1. Run `claude mcp add --transport http labb https://labb.com/api/mcp`.
2. In Claude Code, run `/mcp`, pick `labb` and sign in. A browser opens the same labb.com sign-in and Allow page.

Only active Labb admins can sign in. Readers, reps and members are refused.

### What Claude can do right away

Reads of everything above, lead status, notes, segment, archive and unarchive, campaign drafts and edits, a test email to yourself, trade show status, and course edits that don't change the course's status or price.

### What needs a human Approve

These tools change nothing on their own. Claude gets an approval link, and the change only happens after you click Approve in Admin → Settings → Claude approvals (`/admin/approvals`):

- `lead_pass_to_partner`, `lead_return`
- `member_create`, `member_resend_invite`, `member_disable`, `member_enable`, `member_set_cpp_program`
- `learner_enroll`
- `course_update` when it changes the course's status or price
- `price_item_save`, `price_item_delete`
- `settings_set_notify_emails`, `settings_set_qt_pricing`
- `campaign_delete`

Approval links expire after 30 minutes. Only the admin who asked Claude can approve, while signed in to labb.com in the browser. The request is checked again when you approve, so if the lead or member changed in the meantime, it may be refused.

Invites go out by email only. If email isn't set up, the invite tools refuse and point you to `/admin/members`.

### What Claude can never do

- Send a campaign or start a sequence to a list. A human sends from `/admin/email`.
- Reset a password.
- Change who has admin access.
- Terminate a CPP member. Do that from the member's page in `/admin/members`.
- Export leads in bulk. The CSV export stays in the web admin.
- See staff accounts (admins and readers), tokens, or invite, setup and sign-in links.

A test email (`campaign_send_test`) goes only to the signed-in admin's own address.

### Revoking

Go to Settings → Connected Claude sessions (`/admin/settings#claude`) and click Revoke. You can only revoke your own sessions.

Disabling an admin or changing their password ends their Claude access on the next request.

### Activity

Every change Claude makes is logged in `admin_events` with channel `claude`. Changes from the web admin are logged there with channel `web`. Lead history shows the admin's name followed by "(via Claude)", and member history adds "(via Claude)" to the entry.

### Deploy notes

- Migration `137_admin_mcp.sql` is additive: it only creates new tables (`admin_events`, `oauth_clients`, `oauth_codes`, `oauth_tokens`, `admin_pending_actions`).
- `NEXT_PUBLIC_SITE_URL` must match the live host (`https://labb.com`). The sign-in metadata and approval links are built from it.
- The per-IP limit on failed sign-ins relies on Cloudflare setting `cf-connecting-ip`. Requests with no usable client IP skip that limit; the per-token limit (120 calls a minute) still applies.
- Rate limits are kept in memory, per instance, and reset on restart.

### Developer notes

- Tests need a local Docker Postgres. Either use `labb-lc-test-pg` on `127.0.0.1:55433/labb_lc_test` (the default), or use `labb-mcp-test-pg` on `127.0.0.1:55432/labb_mcp_test` by setting `TEST_DATABASE_URL`. `tests/dbGuard.ts` refuses anything else.
- `npm test` needs Node 22.12 or newer. `npm run build` runs on Node 20–22.
- Code: `app/api/mcp/route.ts` (endpoint), `lib/mcp/` (tools), `lib/oauth.ts` (sign-in), `lib/pending.ts` (approvals), `lib/admin/` (services shared with the web admin).
