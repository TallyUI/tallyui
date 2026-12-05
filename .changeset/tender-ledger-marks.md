---
'@tallyui/components': minor
---

TenderLedger (Cart `tenderLedger`) takes `legNote` for a host's muted line under a leg. The cart's closing ledger now also shows, as WCPOS v2's checkout cart does, a cash leg's Tendered and change and a Change row in the payment totals when the till hands cash back; every Cart that passes `tenderLedger` gets these two without a new prop.
