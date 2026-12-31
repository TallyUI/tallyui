---
"@tallyui/pos": minor
"@tallyui/components": minor
---

A sale with no products on it keeps its order discount, its coupons, its note and its custom fields when the store's tax settings or currency change. Before, the empty sale was made again without them and nothing was said, so the products added next were sold at full price.

Two things cannot stay. A fixed discount and any coupon go when the currency changed. A discount or a coupon goes when the new settings do not take it any more, or the coupon cannot be put on again (a coupon the store prices per line, when the change waited for the last product to be removed). The cashier is then told what went, for example "The store's settings changed, so the discount on this sale was removed. Check the sale before taking payment." `useSale` has this as `discountsRemoved`, with `dismissDiscountsRemoved()`, and `Cart` shows it until the cashier dismisses it, another sale is opened or the sale is finished. `Cart` has no setting that turns it off.

A store order that was opened for editing and emptied gives nothing to the sale that follows it: its discount and coupons are named in the notice, its note and custom fields go as before.
