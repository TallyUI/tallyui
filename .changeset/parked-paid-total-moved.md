---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A parked sale that holds a payment taken at the till now opens with the total and tax it was parked with, or not at all. Before this, a change of the store's settings after the sale was parked could open it at another total: a customer who had paid 23.80 for a sale with a fee could be shown a sale of 21.90, or owe money again.

- `useSale().resume` answers `PARKED_SALE_SETTINGS_CHANGED` when the sale holds a till payment, captured or in motion, and its total or tax would not be the parked one. This matters when prices with or without tax, tax rounding or the tax exemption changed after the sale was parked. The sale stays parked and unchanged. Before, only a sale with a coupon whose figures did not add up was refused.
- A sale with a carried coupon (a refused order that was reopened) is refused at `resume` too. Before, it opened and was refused at the payment.
- A sale whose card payment is still in motion now keeps its parked prices and tax rates, as a paid sale does.
- `OrderManager.resumeOrder` rejects with the same text, and it now keeps the coupons of a sale that holds a payment.
- `PARKED_SALE_SETTINGS_CHANGED` has a new text: "The figures of this parked sale are not the same under the store's settings today, so it was not opened. It is still parked. It can be resumed once the settings are as they were when it was parked."
- A reopened store order whose payments were all taken by the store still opens at the figures of today, and is then finished with a refund due or the rest to pay. When its total moved, `useSale().error` now says so, for example "The total of this sale was €23.80 when it was parked. It is now €21.90." The new export `parkedTotalChanged(from, to)` builds that sentence, and components have the key `pos_sale.parked_total_changed` for it.

A parked sale without a payment resumes as before, at the figures of today.
