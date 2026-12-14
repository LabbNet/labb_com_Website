import { contactName, type LeadContact } from "@/lib/leadContacts";

// Contacts on a lead: the primary (the lead's own name, email and phone) plus additional people at the same
// organization. Used on the Labb admin lead page and on CPP members' leads.
export function LeadContactsCard({ action, leadId, primary, contacts, back, note }: {
  action: string; leadId: string; back?: string; note?: string;
  primary: { name: string; email: string; phone: string | null };
  contacts: LeadContact[];
}) {
  const hidden = (a: string, cid?: string) => (
    <>
      <input type="hidden" name="id" value={leadId} /><input type="hidden" name="action" value={a} />
      {cid && <input type="hidden" name="cid" value={cid} />}
      {back && <input type="hidden" name="back" value={back} />}
    </>
  );
  const fields = (c?: LeadContact) => (
    <div className="lc-fields">
      <div className="field"><label>First name<input name="c_first" defaultValue={c?.first_name || ""} maxLength={80} /></label></div>
      <div className="field"><label>Last name<input name="c_last" defaultValue={c?.last_name || ""} maxLength={80} /></label></div>
      <div className="field"><label>Title<input name="c_title" defaultValue={c?.title || ""} maxLength={120} placeholder="Office manager" /></label></div>
      <div className="field"><label>Email<input name="c_email" type="email" defaultValue={c?.email || ""} maxLength={200} /></label></div>
      <div className="field"><label>Phone<input name="c_phone" defaultValue={c?.phone || ""} maxLength={40} /></label></div>
    </div>
  );
  return (
    <div className="lc-card">
      <h3 className="lc-title">Contacts ({contacts.length + 1})</h3>
      <ul className="lc-list">
        <li>
          <div><strong>{primary.name}</strong> <span className="tag plain">Primary</span>
            <span className="lc-sub"><a href={`mailto:${primary.email}`}>{primary.email}</a>{primary.phone ? ` · ${primary.phone}` : ""}</span></div>
        </li>
        {contacts.map((c) => (
          <li key={c.id}>
            <div><strong>{contactName(c)}</strong>{c.title ? <span className="fine">, {c.title}</span> : null}
              <span className="lc-sub">{c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : "No email"}{c.phone ? ` · ${c.phone}` : ""}</span></div>
            <div className="lc-acts">
              {c.email && <form action={action} method="post">{hidden("contact-primary", c.id)}<button className="linkish" type="submit">Make primary</button></form>}
              <form action={action} method="post">{hidden("contact-remove", c.id)}<button className="linkish lc-del" type="submit">Remove</button></form>
            </div>
            <details className="lc-edit"><summary>Edit</summary>
              <form action={action} method="post">{hidden("contact-edit", c.id)}{fields(c)}<button className="btn btn-outline-dark btn-sm" type="submit">Save contact</button></form>
            </details>
          </li>
        ))}
      </ul>
      <details className="lc-add"><summary>+ Add a contact</summary>
        <form action={action} method="post">{hidden("contact-add")}{fields()}<button className="btn btn-primary btn-sm" type="submit">Add contact</button></form>
      </details>
      <p className="fine lc-note">{note || "Quotes, emails and meeting invites go to the primary contact. Use Make primary to send them to someone else."}</p>
    </div>
  );
}
