---
'@tallyui/components': minor
---

`Receipt`'s on-screen text now reads through the catalogue (i18n slice 5a). This covers:

- the tax, subtotal, discount, total, payment, change and refund rows;
- the order, reprint, cashier, register and customer lines;
- the Print receipt / Print again button;
- the New sale button.

English text is unchanged, and a `taxLabel` or `doneLabel` you pass still wins. Store data such as names, discount labels and charge names is never translated. The printed receipt templates in `@tallyui/pos` are not part of this change.
