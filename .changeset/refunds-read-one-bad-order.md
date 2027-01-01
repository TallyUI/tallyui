---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
'@tallyui/connector-medusa': minor
'@tallyui/connector-vendure': minor
'@tallyui/pos': minor
---

One order that cannot be read no longer stops a whole refunds read. `getOrders` takes an optional `onUnreadable(id)`: an order the store sent but the connector cannot read is left out and its ID is given to the callback. Without it the call rejects, as before. `useStoreRefundsInRange` uses it: in a report with a scope the refund of such an order is in `unscoped`, and its order is named in the new `unreadableOrders`. Show both, because such a refund is not in the report's refund figure.
