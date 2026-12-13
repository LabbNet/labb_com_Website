import Link from "next/link";
import type { Metadata } from "next";
import { AdminBar, Flash } from "@/components/AdminBar";
import { fmtDate, readFlash, requireAdmin } from "@/lib/admin";
import { audienceLabel, CONTRACT_AUDIENCES, CONTRACT_RULES, contractLink, listContracts, ruleLabel } from "@/lib/quoteContracts";

export const metadata: Metadata = { title: "Contract library", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// Contracts that go on quotes (Section 5). Labb uploads each one once and decides who can use it and when it's added by itself.
export default async function ContractLibrary() {
  await requireAdmin("/admin/sales-quotes/contracts");
  const [rows, flash] = await Promise.all([listContracts(), readFlash()]);
  const live = rows.filter((r) => r.active);
  const retired = rows.filter((r) => !r.active);
  const form = (action: string, children: React.ReactNode, extra: Record<string, string> = {}) => (
    <form action="/api/admin/sales-quotes" method="post" encType="multipart/form-data">
      <input type="hidden" name="action" value={action} />
      {Object.entries(extra).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {children}
    </form>
  );
  return (
    <>
      <AdminBar title="Contract library" current="/admin/sales-quotes" />
      <section className="section qb" style={{ paddingTop: 32 }}>
        <div className="wrap">
          <p style={{ marginTop: 0 }}><Link href="/admin/sales-quotes">← Quotes</Link></p>
          <Flash flash={flash} />
          <h1 style={{ fontSize: "1.8rem", margin: "0 0 6px" }}>Contract library</h1>
          <p style={{ marginTop: 0 }}>Upload a contract once. Choose who can put it on a quote and when it&apos;s added by itself. Contracts show in <strong>Section 5, Contracts and agreements</strong>, just before What is due, and when. The client opens each PDF from the quote, and signing the quote accepts them. CPP members choose from the contracts shared with them.</p>

          <div className="hero-card" style={{ overflowX: "auto" }}>
            <h2>In use</h2>
            {/* One row per contract. Each row's fields belong to that row's form (form attribute), so every value sits in its own column. */}
            <table className="meet-table ctl-table">
              <colgroup><col style={{ width: "30%" }} /><col style={{ width: "8%" }} /><col style={{ width: "23%" }} /><col style={{ width: "25%" }} /><col style={{ width: "14%" }} /></colgroup>
              <thead><tr><th>Contract</th><th>Version</th><th>Available to</th><th>Added automatically when the quote includes</th><th></th></tr></thead>
              <tbody>
                {!live.length && <tr><td colSpan={5}>No contracts yet. Upload the first one below.</td></tr>}
                {live.map((c) => {
                  const f = `ct-${c.id}`;
                  return (
                    <tr key={c.id}>
                      <td>
                        <input form={f} name="title" defaultValue={c.title} maxLength={200} aria-label="Title" />
                        <span className="fine" style={{ display: "block", marginTop: 4, textAlign: "left" }}><a href={contractLink(c.id)} target="_blank" rel="noreferrer">{c.filename}</a> · {Math.max(1, Math.round(c.size_bytes / 1024))} KB · uploaded {fmtDate(c.created_at)}{c.uploaded_by_name ? ` by ${c.uploaded_by_name}` : ""}</span>
                      </td>
                      <td><input form={f} name="version" defaultValue={c.version} maxLength={20} aria-label="Version" /></td>
                      <td><select form={f} name="audience" defaultValue={c.audience} aria-label="Available to">{CONTRACT_AUDIENCES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select></td>
                      <td><select form={f} name="auto_rule" defaultValue={c.auto_rule} aria-label="Added automatically when the quote includes">{CONTRACT_RULES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select></td>
                      <td>
                        <div className="ctl-acts">
                          <form id={f} action="/api/admin/sales-quotes" method="post"><input type="hidden" name="action" value="contract-lib-update" /><input type="hidden" name="contract" value={c.id} /><button className="btn btn-outline-dark btn-sm" type="submit">Save</button></form>
                          {form("contract-lib-toggle", <button className="linkish" type="submit">Retire</button>, { contract: c.id })}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="fine" style={{ textAlign: "left" }}>To change a contract&apos;s text, upload the new PDF below and pick it under Replaces. Quotes already signed keep the version the client signed.</p>
          </div>

          <div className="hero-card">
            <h2>Upload a contract</h2>
            {form("contract-lib-upload", <div className="qb-fields">
              <div className="field qb-wide"><label htmlFor="cl-title">Title<span className="req">*</span></label><input id="cl-title" name="title" required maxLength={200} placeholder="For example: Labb Station Subscription Agreement" /></div>
              <div className="field"><label htmlFor="cl-ver">Version</label><input id="cl-ver" name="version" defaultValue="1.0" maxLength={20} /></div>
              <div className="field"><label htmlFor="cl-file">PDF file<span className="req">*</span></label><input id="cl-file" name="file" type="file" accept="application/pdf" required /></div>
              <div className="field"><label htmlFor="cl-aud">Available to</label><select id="cl-aud" name="audience" defaultValue="both">{CONTRACT_AUDIENCES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select></div>
              <div className="field"><label htmlFor="cl-rule">Add automatically when the quote includes</label><select id="cl-rule" name="auto_rule" defaultValue="">{CONTRACT_RULES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select></div>
              <div className="field"><label htmlFor="cl-rep">Replaces (optional)</label><select id="cl-rep" name="replaces" defaultValue=""><option value="">Nothing, this is a new contract</option>{live.map((c) => <option key={c.id} value={c.id}>{c.title} (v{c.version})</option>)}</select></div>
              <div className="field"><button className="btn btn-primary" type="submit">Upload</button></div>
            </div>)}
          </div>

          {retired.length > 0 && (
            <div className="hero-card" style={{ overflowX: "auto" }}>
              <h2>Retired</h2>
              <table className="meet-table"><tbody>
                {retired.map((c) => (
                  <tr key={c.id}><td><a href={contractLink(c.id)} target="_blank" rel="noreferrer"><strong>{c.title}</strong></a> <span className="fine">v{c.version} · {audienceLabel(c.audience)} · {ruleLabel(c.auto_rule)}</span></td>
                    <td style={{ textAlign: "right" }}>{form("contract-lib-toggle", <button className="linkish" type="submit">Bring back</button>, { contract: c.id })}</td></tr>
                ))}
              </tbody></table>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
