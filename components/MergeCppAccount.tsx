// Merge another CPP account into this one (the account whose page this is stays). One click: pick the
// account and press Merge accounts.
type Option = { id: string; label: string };

export function MergeCppAccount({ id, name, options, back }: { id: string; name: string; options: Option[]; back?: string }) {
  return (
    <form action="/api/admin/members/cpp" method="post">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value="merge" />
      {back && <input type="hidden" name="back" value={back} />}
      <div className="fields" style={{ gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "end" }}>
        <div className="field">
          <label htmlFor={`merge-from-${id}`}>Account to merge into {name}</label>
          <select id={`merge-from-${id}`} name="from" required defaultValue="">
            <option value="" disabled>Choose an account</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>
        <button type="submit" className="btn btn-primary">Merge accounts</button>
      </div>
      <p className="fine-print" style={{ margin: "8px 0 0" }}>
        The chosen account&apos;s contracts, payment status, history, leads, quotes, requests, course enrollments and sales reps move to {name}. Its email
        stays as an alternate sign-in email here, and its separate login is deleted. This can&apos;t be undone.
      </p>
    </form>
  );
}
