import { sameOrigin } from "@/lib/auth";
import { go } from "@/lib/http";
import { SURVEY_QUESTIONS, submitSurvey, surveyByToken, surveyOpen, type SurveyKey } from "@/lib/surveys";

// Saves a post-call feedback survey response.
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token;
  const back = (q: string) => go(req, `/survey/${token}${q}`);
  if (!(await sameOrigin())) return back("?e=session");
  const r = await surveyByToken(token);
  if (!r || !surveyOpen(r)) return back("");
  const fd = await req.formData();
  const ratings = {} as Record<SurveyKey, number | null>;
  for (const q of SURVEY_QUESTIONS) {
    const v = String(fd.get(q.key) ?? "");
    if (v === "na") ratings[q.key] = null;
    else if (/^[1-5]$/.test(v)) ratings[q.key] = Number(v);
    else return back("?e=missing");
  }
  const comments = String(fd.get("comments") ?? "").replace(/\r/g, "").trim().slice(0, 4000);
  await submitSurvey(r, ratings, comments);
  return back("?done=1");
}
