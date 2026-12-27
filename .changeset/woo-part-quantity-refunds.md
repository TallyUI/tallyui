---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/connector-woocommerce': minor
---

The refund sums (`refundableLines`, `priceRefund`, `refundTaxOf`) and the WooCommerce refund body (`wooRefundToStore`) can take a part quantity, such as 0.5 of a line of 2.5, when the app asks for it with `partQuantities: true`. The quantities an app without it can refund do not change. For WooCommerce, pass it only while the store's `decimalQuantity` capability is 1, read afresh for each refund.
