// Lead-to-client wording shared by server code and client components. No imports: safe in the browser bundle.

/** Contract O4: replaces "Due at acceptance", the per-box shipping line and "taxes at checkout" on new-flow quotes. */
export const NEW_FLOW_BILLING_NOTE =
  "Nothing is charged today. Your card on file is billed on your start date: software per your term, and equipment and shipping when it ships. Taxes are added where they apply.";

/** Shipping wording on new-flow quotes, where the shipping cell or total would be. */
export const NEW_FLOW_SHIPPING = "Standard UPS rates";
