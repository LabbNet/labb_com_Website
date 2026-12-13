import { easternToDate } from "@/lib/imageSize";

// A block of reads time for one person: the same start and end time on chosen weekdays between two dates
// (Eastern time). An end time at or before the start runs past midnight into the next day.
export const MAX_BLOCK_DAYS = 120;
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export type Block = { from: string; to: string; days: number[]; start: string; end: string };
export type BlockResult = { ok: true; shifts: { s: Date; e: Date }[] } | { ok: false; error: string };

const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(new Date(`${d}T12:00:00Z`).getTime());
const addDay = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export function blockShifts(b: Block): BlockResult {
  if (!isDate(b.from) || !isDate(b.to)) return { ok: false, error: "Choose a first and last date." };
  if (b.to < b.from) return { ok: false, error: "The last date is before the first date." };
  const span = Math.round((new Date(`${b.to}T12:00:00Z`).getTime() - new Date(`${b.from}T12:00:00Z`).getTime()) / 86_400_000) + 1;
  if (span > MAX_BLOCK_DAYS) return { ok: false, error: `Assign up to ${MAX_BLOCK_DAYS} days at a time.` };
  if (!/^\d{2}:\d{2}$/.test(b.start) || !/^\d{2}:\d{2}$/.test(b.end)) return { ok: false, error: "Enter a start and end time." };
  if (b.start === b.end) return { ok: false, error: "The start and end time are the same." };
  const days = new Set(b.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6));
  if (!days.size) return { ok: false, error: "Choose at least one day of the week." };
  const shifts: { s: Date; e: Date }[] = [];
  for (let i = 0; i < span; i++) {
    const date = addDay(b.from, i);
    const dow = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7; // 0 = Monday
    if (!days.has(dow)) continue;
    const s = easternToDate(`${date}T${b.start}`);
    const e = easternToDate(`${b.end > b.start ? date : addDay(date, 1)}T${b.end}`);
    if (!s || !e || e <= s) continue;
    shifts.push({ s, e });
  }
  if (!shifts.length) return { ok: false, error: "None of the chosen weekdays fall between those dates." };
  return { ok: true, shifts };
}
