---
'@tallyui/core': minor
---

The refund sums (`refundableLines`, `priceRefund`, `refundTaxOf`) and the WooCommerce refund body (`wooRefundToStore`) can take a part quantity, such as 0.5 of a line of 2.5, when the app asks for it with `partQuantities: true`. Nothing changes for an app that does not. Do not pass it for WooCommerce yet: until the till limits each line by money (#3422), one line can be refunded for more than it cost.
