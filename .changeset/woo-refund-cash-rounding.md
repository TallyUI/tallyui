---
"@tallyui/connector-woocommerce": minor
---

A WooCommerce refund of everything on a cash-rounded sale can now hand the rounding back. `wooRefundQuote` and `wooRefundToStore` take `cashRoundingMinor` when the refund gives back the last items of the order and the amount is exactly what is left of the order's Rounding fee; the fee goes on the refund as its own line. It is refused when an earlier refund in the store may have given it back already (money put to no row of the order, more on a row than was sold on it, or a row sold below 0 that it touched and did not take back whole), unless the new refund takes all the money left. Before, any refund with that field was refused. Refunds without the field are unchanged.
