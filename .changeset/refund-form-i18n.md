---
"@tallyui/components": patch
---

`RefundForm`, `RefundModal` and `RefundNeedsAdminNotice` read their words from the catalogue:
- the form's headings, field labels and hints, its validation messages, the destination choices, and the submit, confirm and cash-step lines (`refund_form.*`), with Total, Product, Price, Shipping and Cancel reusing `common.*`;
- the modal's title and its close button's name (`refund_modal.*`);
- the notice's Check again button (`refund_needs_admin.check_again`).

The English and every amount are unchanged. Price-parsing messages from the price form and the needs-admin lead line from `@tallyui/pos` stay English for now.
