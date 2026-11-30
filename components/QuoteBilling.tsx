"use client";
import { useState } from "react";

export type BillingDefaults = { email?: string; phone?: string; address1?: string; address2?: string; city?: string; state?: string; zip?: string };

const STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR".split(" ");

function Address({ p, d, on }: { p: "b" | "s"; d: BillingDefaults; on: boolean }) {
  return (
    <>
      <div className="field qb-wide"><label htmlFor={`${p}-a1`}>Street address<span className="req">*</span></label><input id={`${p}-a1`} name={`${p}_address1`} required={on} maxLength={160} autoComplete={`${p === "b" ? "billing" : "shipping"} address-line1`} defaultValue={d.address1} /></div>
      <div className="field qb-wide"><label htmlFor={`${p}-a2`}>Suite, unit or floor</label><input id={`${p}-a2`} name={`${p}_address2`} maxLength={160} autoComplete={`${p === "b" ? "billing" : "shipping"} address-line2`} defaultValue={d.address2} /></div>
      <div className="qb-city">
        <div className="field"><label htmlFor={`${p}-city`}>City<span className="req">*</span></label><input id={`${p}-city`} name={`${p}_city`} required={on} maxLength={100} autoComplete={`${p === "b" ? "billing" : "shipping"} address-level2`} defaultValue={d.city} /></div>
        <div className="field"><label htmlFor={`${p}-st`}>State<span className="req">*</span></label>
          <select id={`${p}-st`} name={`${p}_state`} required={on} defaultValue={(d.state || "").toUpperCase()} autoComplete={`${p === "b" ? "billing" : "shipping"} address-level1`}>
            <option value="">Select</option>{STATES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select></div>
        <div className="field"><label htmlFor={`${p}-zip`}>ZIP<span className="req">*</span></label><input id={`${p}-zip`} name={`${p}_zip`} required={on} pattern="\d{5}(-?\d{4})?" inputMode="numeric" maxLength={10} autoComplete={`${p === "b" ? "billing" : "shipping"} postal-code`} defaultValue={d.zip} /></div>
      </div>
    </>
  );
}

// Billing record the client must complete before signing. Shipping fields appear only when the box is checked.
export function QuoteBilling({ d }: { d: BillingDefaults }) {
  const [ship, setShip] = useState(false);
  return (
    <fieldset className="qb-billing">
      <legend>Billing information</legend>
      <div className="qp-fields">
        <div className="field"><label htmlFor="b-email">Billing email<span className="req">*</span></label><input id="b-email" name="b_email" type="email" required maxLength={160} autoComplete="email" defaultValue={d.email} /></div>
        <div className="field"><label htmlFor="b-phone">Billing phone<span className="req">*</span></label><input id="b-phone" name="b_phone" type="tel" required minLength={10} maxLength={30} pattern="[\d\s().+\-x]{10,30}" autoComplete="tel" defaultValue={d.phone} /></div>
      </div>
      <Address p="b" d={d} on />
      <label className="qp-check"><input type="checkbox" name="ship_diff" value="1" checked={ship} onChange={(e) => setShip(e.target.checked)} /> Ship to a different address</label>
      {ship && (
        <div className="qb-ship">
          <div className="field qb-wide"><label htmlFor="s-attn">Ship to (name or department)</label><input id="s-attn" name="s_attn" maxLength={120} autoComplete="shipping name" /></div>
          <Address p="s" d={{}} on />
        </div>
      )}
    </fieldset>
  );
}
