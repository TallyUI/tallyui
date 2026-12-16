---
'@tallyui/pos': minor
'@tallyui/components': patch
---

Discarding a parked sale that holds a taken payment, or whose saved data can't be read, now needs an approval and leaves a record. Plain `discard` and `deleteParkedOrder` refuse such a draft with `PARKED_DISCARD_NEEDS_APPROVAL`. `useParkedSales().discardWithApproval(id, { sessionId, approvedBy, approvedByName?, reason? })` marks it discarded in place instead of deleting it, so its payments stay on the session's expected figures and its Z. A discarded draft no longer lists, resumes or reopens (`PARKED_SALE_DISCARDED`, reopen refusal `discarded_draft`). A draft with no money discards as before (ADR-103).
