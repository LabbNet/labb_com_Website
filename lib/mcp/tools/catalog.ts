import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AdminCtx } from "@/lib/admin/context";
import {
  COURSE_NOT_FOUND,
  courseSnapshot,
  enrollState,
  notifySnapshot,
  PRICE_ITEM_NOT_FOUND,
  priceItemSnapshot,
  qtSnapshot,
  setTradeShowStatus,
  TRADE_SHOW_NOT_FOUND,
  updateCourse,
  type CourseEdit,
  type PriceItemInput,
  type QtPrices,
} from "@/lib/admin/catalog";
import { getSettings, listCourses, listLearners, listPriceItems, listTradeShows, TRADE_SHOW_FILTERS, tradeShowNote } from "@/lib/admin/reads";
import { COURSE_TYPES } from "@/lib/courses";
import { PRICE_CATEGORIES } from "@/lib/cppPricing";
import { TS_STATUSES } from "@/lib/tradeShows";
import { DESTRUCTIVE, fromResult, json, propose, READ, tool, toolError, WRITE } from "@/lib/mcp/util";

// Courses, learners, the CPP price list, trade show requests and site settings. Course edits that
// don't touch status or price apply directly; everything else that changes the catalog or settings
// goes through an approval link. Each proposal carries the values Claude based it on (`from` /
// `expect`), so approval refuses if the record changed in between.

const NEEDS_APPROVAL = "Nothing changes until the admin opens the returned approval_url and approves it.";
const ID = z.union([z.number().int().positive(), z.string().max(18).regex(/^\d{1,18}$/)]);
const enumOf = <T extends string>(values: readonly T[]) => z.enum(values as [T, ...T[]]);
const CENTS = z.number().int().min(0);
const OPT_CENTS = CENTS.nullable().optional();

/** The keys of `o` whose value is not undefined, as a new object. */
function given<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function pick<T extends object>(o: T, keys: string[]): Partial<T> {
  return Object.fromEntries(keys.map((k) => [k, (o as Record<string, unknown>)[k]])) as Partial<T>;
}

const QT_KEYS = ["shippingCents", "shipping2DayCents", "shippingGroundCents", "proctorNonObservedCents", "proctorObservedCents"] as const;

export function register(server: McpServer, ctx: AdminCtx): void {
  // ---- Reads ----

  tool(
    server,
    "courses_list",
    {
      title: "List courses",
      description: "Every course in the catalog with its status, price (cents and dollars), CPP access and whether it has a course file.",
      input: {},
      annotations: READ,
    },
    async () => {
      const courses = await listCourses();
      return json({ count: courses.length, courses });
    },
  );

  tool(
    server,
    "learners_list",
    {
      title: "List course learners",
      description: "Course enrollments newest first, with progress and the learner's account. At most 200 rows (default 50).",
      input: {
        course: z.string().max(60).optional().describe("Course slug from courses_list."),
        q: z.string().max(80).optional().describe("Text in the learner's name, email or clinic."),
        limit: z.number().int().optional().describe("Rows to return, 1 to 200 (default 50)."),
      },
      annotations: READ,
    },
    async (a) => {
      const learners = await listLearners({ course: a.course, q: a.q, limit: a.limit });
      return json({ count: learners.length, learners });
    },
  );

  tool(
    server,
    "price_items_list",
    {
      title: "List CPP price items",
      description: "The CPP member price list, by category and list order. Prices are in cents (null = not offered). At most 200.",
      input: { category: enumOf(PRICE_CATEGORIES.map((c) => c.value)).optional() },
      annotations: READ,
    },
    async (a) => {
      const items = await listPriceItems(a.category);
      return json({ count: items.length, items });
    },
  );

  tool(
    server,
    "trade_shows_list",
    {
      title: "List trade show requests",
      description: 'CPP members\' trade show support requests by show date. Default "open" (requested or approved). At most 200.',
      input: { status: enumOf(TRADE_SHOW_FILTERS).optional() },
      annotations: READ,
    },
    async (a) => {
      const requests = await listTradeShows({ status: a.status });
      return json({ count: requests.length, requests });
    },
  );

  tool(
    server,
    "settings_get",
    {
      title: "Get site settings",
      description:
        "Who gets new website lead emails, Quick Test shipping and proctor prices (cents), and which mail providers are set up (names only).",
      input: {},
      annotations: READ,
    },
    async () => json(await getSettings()),
  );

  // ---- Instant writes ----

  tool(
    server,
    "trade_show_set_status",
    {
      title: "Set a trade show request's status",
      description: "Set a request to requested, approved, shipped or declined, with an optional note the member sees. Leave note out to keep the current one; null clears it.",
      input: {
        id: ID.describe("Request id from trade_shows_list."),
        status: enumOf(TS_STATUSES.map((s) => s.value)),
        note: z.string().max(500).nullable().optional(),
      },
      annotations: WRITE,
    },
    async (a) => {
      const id = String(a.id);
      let note = a.note;
      if (note === undefined) {
        const cur = await tradeShowNote(id);
        if (cur === undefined) return toolError(TRADE_SHOW_NOT_FOUND);
        note = cur;
      }
      return fromResult(await setTradeShowStatus(ctx, id, a.status, note));
    },
  );

  tool(
    server,
    "course_update",
    {
      title: "Update a course",
      description:
        "Edit a course's catalog listing. Fields left out keep their current values. Edits that don't change the status or " +
        "price are saved right away. Changing the status or price returns an approval_url instead; " +
        NEEDS_APPROVAL,
      input: {
        slug: z.string().max(60).regex(/^[a-z0-9-]{1,60}$/).describe("Course slug from courses_list."),
        title: z.string().max(160).optional(),
        short: z.string().max(80).optional().describe("Short name."),
        type: enumOf(Object.keys(COURSE_TYPES) as (keyof typeof COURSE_TYPES)[]).optional(),
        status: z.enum(["live", "coming", "draft"]).optional().describe("live (for sale), coming (coming soon) or draft (hidden). Needs approval to change."),
        overview: z.string().max(600).optional(),
        forWho: z.string().max(200).optional().describe("Who it's for."),
        priceCents: CENTS.nullable().optional().describe("Price in cents, or null for no price. Needs approval to change."),
        pages: z.number().int().nullable().optional(),
        sort: z.number().int().optional().describe("List order."),
        cppIncluded: z.boolean().optional().describe("Included free for CPP members."),
        cppDiscountPct: z.number().int().optional().describe("CPP discount, whole percent 0 to 100."),
      },
      annotations: WRITE,
    },
    async (a) => {
      const { slug, ...rest } = a;
      const patch = given(rest) as Partial<CourseEdit>;
      if (!Object.keys(patch).length) return toolError("Give at least one field to change.");
      const cur = await courseSnapshot(slug);
      if (!cur) return toolError(COURSE_NOT_FOUND);
      const gated = (patch.status !== undefined && patch.status !== cur.status) || (patch.priceCents !== undefined && patch.priceCents !== cur.priceCents);
      if (!gated) return fromResult(await updateCourse(ctx, slug, patch, { instant: true }));
      const from = pick(cur, [...new Set(["status", "priceCents", ...Object.keys(patch)])]);
      return propose(ctx, "course_update", { slug, from, ...patch });
    },
  );

  // ---- Approval-gated ----

  tool(
    server,
    "learner_enroll",
    {
      title: "Enroll a learner in a course (needs approval)",
      description:
        "Ask to enroll someone in a course. A new email gets a learner account and a setup email; an existing account is emailed. " +
        `Requires email to be set up. ${NEEDS_APPROVAL}`,
      input: {
        course: z.string().max(60).regex(/^[a-z0-9-]{1,60}$/).describe("Course slug from courses_list."),
        name: z.string().min(1).max(120),
        email: z.string().min(3).max(160),
      },
      annotations: WRITE,
    },
    async (a) => {
      const state = await enrollState(a.email);
      if (state === "disabled") return toolError(`The account for ${a.email.trim().toLowerCase()} is disabled. Enable it first.`);
      return propose(ctx, "learner_enroll", { course: a.course, name: a.name, email: a.email, expect: state });
    },
  );

  tool(
    server,
    "price_item_save",
    {
      title: "Add or edit a CPP price item (needs approval)",
      description:
        "Ask to add a CPP price item (leave out id; category and name required) or edit one (with id; fields left out keep their values). " +
        `Prices are whole cents; null means not offered. ${NEEDS_APPROVAL}`,
      input: {
        id: ID.optional().describe("Price item id from price_items_list. Leave out to add an item."),
        category: enumOf(PRICE_CATEGORIES.map((c) => c.value)).optional(),
        name: z.string().max(160).optional(),
        sku: z.string().max(60).nullable().optional(),
        description: z.string().max(600).nullable().optional(),
        unit: z.string().max(60).nullable().optional(),
        sl1Cents: OPT_CENTS.describe("Service level 1 price."),
        sl1MsrpCents: OPT_CENTS.describe("Service level 1 MSRP."),
        sl3Cents: OPT_CENTS.describe("Service level 3 price."),
        sl3MsrpCents: OPT_CENTS.describe("Service level 3 MSRP."),
        onlineCents: OPT_CENTS.describe("Online sale price."),
        productPath: z.string().max(200).nullable().optional().describe("Site product page path, e.g. /test-kits/..."),
        notes: z.string().max(600).nullable().optional(),
        sort: z.number().int().optional(),
        active: z.boolean().optional(),
      },
      annotations: WRITE,
    },
    async (a) => {
      const { id, ...rest } = a;
      const patch = given(rest) as Partial<PriceItemInput>;
      if (id === undefined) {
        if (patch.category === undefined || patch.name === undefined) return toolError("category and name are required to add an item.");
        return propose(ctx, "price_item_save", patch);
      }
      if (!Object.keys(patch).length) return toolError("Give at least one field to change.");
      const cur = await priceItemSnapshot(String(id));
      if (!cur) return toolError(PRICE_ITEM_NOT_FOUND);
      return propose(ctx, "price_item_save", { id: String(id), from: pick(cur, Object.keys(patch)), ...patch });
    },
  );

  tool(
    server,
    "price_item_delete",
    {
      title: "Delete a CPP price item (needs approval)",
      description: `Ask to delete a CPP price item. ${NEEDS_APPROVAL}`,
      input: { id: ID.describe("Price item id from price_items_list.") },
      annotations: DESTRUCTIVE,
    },
    async (a) => propose(ctx, "price_item_delete", { id: String(a.id) }),
  );

  tool(
    server,
    "settings_set_notify_emails",
    {
      title: "Set who gets new lead emails (needs approval)",
      description: `Ask to replace the list of addresses that get an email for each new website lead (1 to 20 addresses). ${NEEDS_APPROVAL}`,
      input: { emails: z.array(z.string().max(160)).min(1).max(20) },
      annotations: WRITE,
    },
    async (a) => propose(ctx, "settings_set_notify_emails", { emails: a.emails, from: { emails: await notifySnapshot() } }),
  );

  tool(
    server,
    "settings_set_qt_pricing",
    {
      title: "Set Quick Test shipping and proctor prices (needs approval)",
      description: `Ask to change Quick Test prices, in whole cents. Give only the prices that change; the rest keep their current values. ${NEEDS_APPROVAL}`,
      input: {
        shippingCents: CENTS.optional().describe("Overnight shipping."),
        shipping2DayCents: CENTS.optional().describe("2-day shipping."),
        shippingGroundCents: CENTS.optional().describe("Ground shipping."),
        proctorNonObservedCents: CENTS.optional().describe("Proctor, non-observed."),
        proctorObservedCents: CENTS.optional().describe("Proctor, observed."),
      },
      annotations: WRITE,
    },
    async (a) => {
      const patch = given(a) as Partial<QtPrices>;
      if (!Object.keys(patch).length) return toolError("Give at least one price to change.");
      const cur = await qtSnapshot();
      const prices = Object.fromEntries(QT_KEYS.map((k) => [k, patch[k] ?? cur[k]])) as QtPrices;
      return propose(ctx, "settings_set_qt_pricing", { ...prices, from: cur });
    },
  );
}
