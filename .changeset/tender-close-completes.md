---
'@tallyui/components': patch
---

Back in TenderPane and Tender completes a fully paid sale, as WCPOS v2's close button does, instead of asking "Cancel this payment?". It does so once, and only while `offline` is not set and no save is running. `backRequest` does the same. A part-paid sale, an offline till, a sale that cannot complete and a save that failed still open the cancel-payment view. A host that passes `back={false}` and no `backRequest` sees no change.
