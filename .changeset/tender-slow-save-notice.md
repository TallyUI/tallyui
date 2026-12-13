---
'@tallyui/components': patch
---

`TenderPane` (and `Tender`) shows "The store isn't answering. Keep waiting." when a completion it started (Complete sale, Retry, or the `completeOnPaid` call) is still running after 4 seconds. The notice clears as soon as that completion succeeds or fails. Nothing else changes: the button, its Retry label and the save itself are unchanged.
