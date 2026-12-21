---
"@tallyui/components": minor
---

`RefundForm` lays out the order's lines as WCPOS v2 does (HOST-ASKS-REFUND-FORM). On a wide screen the six column heads stand over their values. On a phone each line stacks: the full product name with its Restock box, then price and quantity, the stepper and the amount. A host that shows the form in a narrow pane on a wide screen passes the new `lineLayout="stacked"`. Reason is a multi-line field with the same 500-character limit, and `RefundModal` is wider (`max-w-2xl`). Quantities, limits and amounts are unchanged.
