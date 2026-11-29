---
'@tallyui/pos': patch
---

`useSale` refuses `startTender`, `setTender` and `addTender` with `TAX_EXEMPT_UNAVAILABLE` on a tax-exempt sale once the store's capabilities no longer offer exemption, so no payment is taken on a sale `finalizeOrder` would refuse. Turning exemption off stays allowed, and the sale pays again when the capability returns.
