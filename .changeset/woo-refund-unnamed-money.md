---
"@tallyui/connector-woocommerce": minor
"@tallyui/pos": minor
"@tallyui/components": minor
---

Refunding a WooCommerce order now tells the cashier, before confirming, about money the refund does not explain. If the merchant already gave back an amount in the store without saying for what, the till names that amount. If every item comes back while an amount was taken off the order, such as a deposit, the till says how much of it is not settled; when no shipping or fee stays on the order, it says nothing. The cashier then chooses "Refund anyway" or "Cancel"; the refund amount does not change. `wooRefundQuote` returns the figures as `unnamedRefundedMinor` and `unsettledDeductionMinor`, and `RefundForm` shows them when the app passes them on in its `quote`.
