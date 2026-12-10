---
'@tallyui/components': minor
---

`ParkedSales` and `OpenSaleTabs` now read their text through the catalogue (i18n slice 5d). For `ParkedSales` this covers the title, the close, park, resume, discard and cancel buttons and their labels, the item count, the empty state and the discard prompt. For `OpenSaleTabs` it covers the guest name, the partly-paid status, the parked-age badge and the New tab; the guest and partly-paid strings use v2's keys, `pos_cart.guest_with` and `pos_checkout.chip_partly_paid`, so WCPOS translations carry over. The English text is unchanged. Customer and item names are not translated.
