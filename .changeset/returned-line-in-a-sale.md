---
"@tallyui/core": minor
"@tallyui/pos": minor
"@tallyui/components": minor
"@tallyui/connector-woocommerce": minor
---

A sale can hold a returned item next to the items sold: a line with a quantity of -1 or less at its normal price, which takes its price and tax off the total. The cashier has no key for it yet; this is the sale, the storing and the sending of it (`setQuantity(lineId, -1)`).

**The return is not tied to the sale the item came from.** The old order does not change, so the same item can still be refunded there, and the customer would get the money twice.

It works only on a store that declares the new `returnLines` capability: WooCommerce from WCPOS 2.0.11. On every other store no returned item can be made. A returned item and a coupon cannot be in one sale. A sale that totals less than zero takes no payment and cannot be completed, on every store and for any reason, an item with a negative price included: the till now says so before the payment, and the WooCommerce connector no longer sends such an order to be paid; one of exactly zero completes without a payment. A returned line has no discount, cannot be split by items, and an order that holds one cannot be opened again for editing.

If the store stops taking returned items while such a sale holds a captured card payment, the sale can only be parked. While a card payment is still in motion, its parked copy can be neither opened nor discarded. Both last until the store takes returned items again, and nothing is lost.

Going back to an earlier version: a parked sale with a returned item is read there with that item at 0, so the till asks too much. Finish or empty such sales first.
