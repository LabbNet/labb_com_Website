// Vitest setup: points the app at the local throwaway test Postgres, migrates it, and makes sure
// no email can be sent. Refuses any database that is not on this machine.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { assertTestDatabaseUrl } from "./dbGuard";

const url = process.env.TEST_DATABASE_URL || "postgres://labb:labbtest@127.0.0.1:55433/labb_lc_test";
assertTestDatabaseUrl(url);

// No mail provider may be configured in tests: no email is ever sent.
for (const k of ["SENDGRID_API_KEY", "SMTP_USER", "SMTP_PASS", "SMTP_HOST", "SMTP_PORT", "RESEND_API_KEY"]) {
  delete process.env[k];
}
// Never let the migrate script's first-admin bootstrap run.
delete process.env.ADMIN_EMAIL;
delete process.env.ADMIN_NAME;
delete process.env.ADMIN_USERNAME;

process.env.DATABASE_URL = url;
process.env.SESSION_SECRET = "test-session-secret-0123456789abcdefghij"; // 40 chars
process.env.NEXT_PUBLIC_SITE_URL = "https://labb.test";

const g = globalThis as { __labbTestMigrated?: boolean };
if (!g.__labbTestMigrated) {
  execFileSync(process.execPath, [join(process.cwd(), "scripts", "migrate.mjs")], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  // Data migrations (101, 107, 108) load contact rows; empty every table once per process so no
  // test ever sees them. Imported here, after DATABASE_URL is set.
  const { sql } = await import("@/lib/db");
  const { resetDbUsing } = await import("./dbReset");
  await resetDbUsing(sql());
  g.__labbTestMigrated = true;
}
