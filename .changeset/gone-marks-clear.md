---
'@tallyui/pos': minor
---

`useSale` accepts an optional `variantGone` catalogue lookup to clear unavailable marks on a reopened `unknown_variant` sale when the items are sold again. It never adds marks; pass `undefined` until the catalogue is loaded.
