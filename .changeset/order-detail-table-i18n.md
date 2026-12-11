---
"@tallyui/components": patch
---

`OrderDetail`, `OrderDetailActions` and `OrderTable` read their words from the catalogue:
- the detail's Items, Fees and tax-exemption labels and the not-sent line (`order_detail.*`), with Subtotal, Discount, Shipping, Tax and Total reusing `common.*`;
- the action buttons and the delete confirmation (`order_detail_actions.*`, with Close and Receipt from `common.*`);
- the table's sort-button, open-button and loading names (`order_table.*`, with the actions column from `common.actions`).

The English is unchanged.
