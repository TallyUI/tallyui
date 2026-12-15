---
'@tallyui/core': minor
'@tallyui/pos': patch
'@tallyui/components': patch
---

Add the optional `cashierCheckId` to order.create 15 and order.refund 3. Stores can report `cashier_check_refused` without refusing the command or flagging it for cashier attention. The till does not send the id yet.
