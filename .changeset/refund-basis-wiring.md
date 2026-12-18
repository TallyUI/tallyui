---
"@tallyui/core": patch
"@tallyui/pos": minor
"@tallyui/components": minor
---

RefundForm takes an optional `unroundedBasis` and passes it to `priceRefund` and `refundTaxOf`, whose new optional `unrounded` argument keeps its per-rate rows on the capped line figures. `priceRefund` refuses a basis line whose unrounded gross is more than one minor unit per unit away from the line's paid figure (a wrong currency or a 100x figure), and the form shows a message instead of refunding. Without the basis nothing changes (#2668).
In own-payment-only mode, RefundForm refuses `unroundedBasis` together with a non-zero `remainderShareMinor` on the refund that empties the order.
