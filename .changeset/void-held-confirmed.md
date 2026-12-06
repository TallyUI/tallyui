---
'@tallyui/components': patch
---

Cancel payment on a held server card leg now voids the leg locally only when the provider confirms the cancel. A refused, failed or empty answer keeps the leg held and capture-barred, and shows "The reader couldn't void it: {reason}" under the leg; pressing Cancel payment again sends one new cancel (#1889).

A held leg with a payment intent in a view with no payment driver (no `drivers`, as in Cart's `tenderLedger`, or a driver without `void`) is no longer voided locally: it stays held and shows "The reader couldn't void it: void_unsupported", and is resolved from the Tender view with drivers. Only a held leg with no payment intent still voids locally. Check payment now clears the leg's held error.
