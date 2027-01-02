---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/connector-woocommerce': minor
---

A store can be told which register session took a payment when its sale was finished in another one.

New: the `paymentSession` store capability, and `createPaymentSessions`. Make one per store and pass it as `paymentSessions` to both the order outbox and the register outbox. A payment then names its session while the store does not have that session's closing report yet, and that report waits for the sale under the time limit it already has. Without the option, or at a store that does not declare the capability, everything is sent as before.

On WooCommerce the connector sends the payment's own session. When the store already holds the payment under another session, because an answer was lost, the connector sends it once more as the store holds it. It does the same with the order itself when the store holds it with, or without, its session named.

**When the first session's report has already gone:** the store counts the whole payment in the session that finished the sale, and the till counts it in the session that took it. The two reports add up to the same money. When the sale was finished with no session, that payment is in none of the store's reports.
