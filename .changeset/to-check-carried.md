---
'@tallyui/pos': patch
---

pos_orders version 28 adds and indexes the optional local `toCheckSessionId` (identity migration).
A `payment_capture_uncertain` answer that lands after the leg's session closed is carried to the till's open session: its cards to check count the leg, live and on its Z (`useOrderOutbox`'s `openSessionId`, already used for cancel and reverse, now also feeds this).
