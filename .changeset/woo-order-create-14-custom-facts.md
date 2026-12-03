---
'@tallyui/connector-woocommerce': minor
'@tallyui/components': minor
---

`@tallyui/connector-woocommerce`: a stock WCPOS 2.0.7+ store with exclusive prices now advertises order.create 14 and declares `customLineFacts: { virtual: true, downloadable: true }`; no other store declares it. The transport writes a custom line's `virtual: true` and `downloadable: true` only inside that line's `_woocommerce_pos_data` JSON, after `price`, `regular_price` and `tax_status`, which WCPOS reads to set the product's flags (ADR-099 d7). A sale without the facts maps to the same bytes as before.

`@tallyui/components`: the cart's Add charge form shows the "+ Virtual" and "+ Downloadable" rows on a custom item only for a fact the store lists at order.create 14, and passes the chosen facts to `useSale().addCustomLine` (ADR-099 d4).
