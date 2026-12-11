import type { Metadata } from "next";
import { ScheduleForm } from "@/components/ScheduleForm";
import { hostBySlug, memberBySlug } from "@/lib/meetings";

export const metadata: Metadata = { title: "Schedule a call", robots: { index: false, follow: true } };
export const dynamic = "force-dynamic";

// Personal scheduling link: /schedule/james books with that Labb team member; /schedule/acme-testing books with
// that CPP member. Unknown names fall back to anyone available on the Labb team.
export default async function ScheduleWith({ params, searchParams }: { params: Promise<{ who: string }>; searchParams: Promise<{ m?: string }> }) {
  const [{ who }, { m }] = await Promise.all([params, searchParams]);
  const slug = who.toLowerCase();
  const admin = /^[a-z]{1,30}$/.test(slug) ? await hostBySlug(slug) : null;
  if (admin && admin.hours) return <ScheduleForm host={{ ...admin, slug }} m={m} />;
  const member = await memberBySlug(slug);
  if (member) return <ScheduleForm host={member.hours ? { ...member, slug } : null} partner={member} m={m} />;
  return <ScheduleForm host={null} m={m} />;
}
