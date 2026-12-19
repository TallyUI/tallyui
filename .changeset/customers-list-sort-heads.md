---
'@tallyui/components': minor
---

CustomersList takes optional `sort` and `onSortChange` (new `CustomersListSort` type, shaped like `OrderTableSort`): with them the First name, Last name, Email and Date created heads are "Sort by" buttons with `aria-sort`, and the active head shows v2's chevron, up for ascending. Without `sort` the heads stay plain. The list never reorders the rows; the host sorts them.
