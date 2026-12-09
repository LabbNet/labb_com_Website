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
