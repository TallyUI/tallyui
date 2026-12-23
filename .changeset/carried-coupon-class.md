---
'@tallyui/pos': patch
---

A part-paid or paid sale that the store refused, reopened with its coupon amounts carried, can now be parked, resumed and finished when a product or a custom item has a named tax class, as long as the store's tax settings are still the ones it was parked under. Before, the till said the sale had changed and refused the rest of the payment.

A custom item with a tax class now keeps that class when its sale is parked and resumed, so the store is sent the same class as the first time.

When such a sale already holds money and its total or its tax is different after it is resumed, for example because the store switched to prices with tax, the till refuses the next payment and the completion. The way out is to park the sale, discard it and reopen the refused order without the coupon. A sale whose tax exemption is no longer offered is still let through, and the cashier is told that the exemption was removed.
