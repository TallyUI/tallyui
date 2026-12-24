---
"@tallyui/connector-woocommerce": patch
---

WooCommerce payments now name the register session of their sale. The WCPOS plugin counts a payment in a session's expected cash only when the payment's own record names that session. The connector sent none, so the store's figure for a session missed every sale paid at the till, and a till that closed right could be asked for a manager's approval.

- Every payment record sent to a store with the payments ledger (WCPOS 2.0.0 and later) carries `session_id`, the order's session. An order without a session sends the same record as before.
- A payment that an older build recorded without a session, and whose answer was lost, is sent once more as the store knows it, so the sale is not refused. That payment stays without a session on the store.
- Not covered: a payment taken in another session than the one its sale was finished in is named under the finishing session, because WooCommerce does not take a session for each payment yet. Payments settled on an order that is already on the store name no session.
- Not covered: the store counts what it holds when the closure arrives. A sale that arrives after its closure is missing from the store's figure, and a late sale that arrives before the closure is counted in it although the till's Z leaves it out. The store can still ask for a manager's approval then.
