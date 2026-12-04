---
'@tallyui/components': minor
---

The tender ledger gives a held card payment (ruling B) a way out: it says to check the payment before voiding it or taking payment again, with Check payment and Cancel payment. TenderPane passes its drivers to the ledger, and Cart's `tenderLedger` takes `drivers`.
The held Void bars the leg's capture before it sends the reader cancel, and the server driver's `settle` waits for every cancel it sent for the leg before it decides.
