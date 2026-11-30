import { addressLines, type Billing } from "@/lib/salesQuotes";

// Billing record the client gave when signing. Older quotes signed before it was required show a notice.
export function BillingRecord({ b }: { b?: Billing | null }) {
  if (!b) return <p className="muted">No billing record. This quote was signed before billing details were required.</p>;
  return (
    <div className="qb-billrec">
      <div><strong>Billing contact</strong><br /><a href={`mailto:${b.email}`}>{b.email}</a><br />{b.phone}</div>
      <div><strong>Bill to</strong><br />{addressLines(b.bill).map((l) => <span key={l}>{l}<br /></span>)}</div>
      <div><strong>Ship to</strong>{!b.ship && <span className="muted"> (same as billing)</span>}<br />{addressLines(b.ship || b.bill).map((l) => <span key={l}>{l}<br /></span>)}</div>
    </div>
  );
}
