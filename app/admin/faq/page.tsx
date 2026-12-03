import Link from "next/link";
import type { Metadata } from "next";
import { AdminBar, Flash } from "@/components/AdminBar";
import { readFlash, requireAdmin } from "@/lib/admin";
import { FAQ_SECTIONS, listFaqs, type FaqRow } from "@/lib/faqs";

export const metadata: Metadata = { title: "FAQ", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

function Fields({ f }: { f?: FaqRow }) {
  return (
    <>
      <div className="grid g2" style={{ gap: 12 }}>
        <label>Section
          <select name="section" defaultValue={f?.section ?? "about"}>{FAQ_SECTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <label>Order in section (lower shows first)
          <input name="sort" type="number" min={0} defaultValue={f?.sort ?? ""} placeholder="Last" />
        </label>
      </div>
      <label>Question<input name="question" required maxLength={300} defaultValue={f?.question} /></label>
      <label>Answer<textarea name="answer" required rows={4} maxLength={4000} defaultValue={f?.answer} /></label>
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" name="published" value="1" defaultChecked={f ? f.published : true} style={{ width: "auto" }} /> Show on labb.com</label>
    </>
  );
}

export default async function AdminFaq() {
  await requireAdmin("/admin/faq");
  const [flash, rows] = await Promise.all([readFlash(), listFaqs(true)]);
  return (
    <>
      <AdminBar title="FAQ" current="/admin/faq" />
      <section className="section" style={{ paddingTop: 32 }}>
        <div className="wrap" style={{ maxWidth: 980 }}>
          <Flash flash={flash} />
          <div className="ask-admin-head">
            <h1 style={{ fontSize: "1.8rem", margin: 0 }}>FAQ</h1>
            <Link href="/faq" target="_blank">View the public page</Link>
          </div>
          <p style={{ marginTop: 6 }}>Questions on labb.com/faq, grouped by section. Changes show on the site right away. In an answer, <code>[link text](/page)</code> makes a link and a blank line starts a new paragraph.</p>

          <details className="card" style={{ margin: "20px 0 32px" }}>
            <summary style={{ cursor: "pointer", fontWeight: 700 }}>Add a question</summary>
            <form action="/api/admin/faq" method="post" className="faq-edit" style={{ marginTop: 14 }}>
              <input type="hidden" name="action" value="add" />
              <Fields />
              <button className="btn btn-primary" type="submit" style={{ justifySelf: "start" }}>Add question</button>
            </form>
          </details>

          {FAQ_SECTIONS.map(([key, label]) => {
            const items = rows.filter((r) => r.section === key);
            return (
              <div key={key} style={{ marginBottom: 32 }}>
                <h2 style={{ fontSize: "1.25rem" }}>{label} <span className="fine">({items.length})</span></h2>
                {!items.length && <p className="fine" style={{ textAlign: "left" }}>No questions in this section.</p>}
                {items.map((f) => (
                  <details key={f.id} id={`q${f.id}`} className="card" style={{ marginBottom: 8, padding: "12px 16px" }}>
                    <summary style={{ cursor: "pointer", fontWeight: 600 }}>{f.question}{!f.published && <span className="tag" style={{ marginLeft: 8 }}>Hidden</span>}</summary>
                    <form action="/api/admin/faq" method="post" className="faq-edit" style={{ marginTop: 12 }}>
                      <input type="hidden" name="id" value={f.id} />
                      <Fields f={f} />
                      <div className="btn-row" style={{ marginTop: 4 }}>
                        <button className="btn btn-primary" type="submit" name="action" value="save">Save</button>
                        <button className="btn btn-outline-dark" type="submit" name="action" value="delete" formNoValidate>Delete</button>
                      </div>
                    </form>
                  </details>
                ))}
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
