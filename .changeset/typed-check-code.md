---
'@tallyui/components': minor
---

`CustomerDisplaySettings` no longer shows a pairing display's check code on the till, so the cashier can't confirm by glancing at two matching numbers. Each display asking to pair now has a **Check code** field, and the cashier types the code the display shows. Confirm stays disabled until the field has text. A matching code (spaces ignored) calls `onConfirm(claimId)`. A code that does not match calls `onDecline(claimId)` for that display, empties the field and says the display was refused. The props are unchanged, so apps need no code change. `CustomerDisplayPairing`'s waiting screen now reads "The cashier types this code on the till to confirm."
