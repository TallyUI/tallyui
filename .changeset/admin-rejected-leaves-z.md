---
'@tallyui/pos': patch
---

A sale an admin rejected on the store (`TALLY_ADMIN_REJECTED`) leaves the register's expected cash, takings, cards to check, tax and transaction count, live and on the Z, like a sale settled away on the store.
Its till refunds, matched by clientOrderId or orderId, leave the expected cash, refund totals and late refunds with it; a pending one is still listed.
