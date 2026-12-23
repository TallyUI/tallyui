---
'@tallyui/pos': patch
---

A parked sale that opened with a payment keeps its parked tax rates only while that payment stands. When the payment was then voided or declined, the total could move to the store's rates of today without a word. Now `useSale().error` names both totals, for example "The total of this sale was €23.80 when it was parked. It is now €23.90."

It is said for every way such a payment ends, once the last one has ended, and only when the total moved. A message of the action itself comes first. With a coupon that cannot be priced again yet, the total on screen is named first, and the final one when the coupon is priced. The sentence goes when the sale has another total, a product is added from the catalogue or a payment is started. No total changes.
