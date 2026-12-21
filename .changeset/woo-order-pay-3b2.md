---
'@tallyui/pos': minor
---

New `orderPayLocksTill(entry)`: the till takes no tender while the sale's order-pay attempt is open, checking, paid or not paid. The order-pay leg gains `releaseTill(saleId)`, which reads the store for a not-paid attempt and frees the till (journal state `released`) only when the read shows the order still unpaid; offline, unreadable or a failed write keeps the lock.
