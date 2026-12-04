---
'@tallyui/pos': minor
'@tallyui/components': patch
---

A server card leg taken before 6.11 (its id is not a UUID) now completes. It keeps its own id and gains `serverPaymentId`, a UUIDv7 minted once before the first finalize, which is stored and sent as its `clientPaymentId`. The stored payment keeps the old id as `legacyLegId` when the collect gave no provider refs, and the order shows a `payment_id_renewed` warning.
