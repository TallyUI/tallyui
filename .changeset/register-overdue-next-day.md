---
'@tallyui/pos': patch
---

`useRegisterSession`'s `overdue` follows WCPOS v2: a register opened after `expectedCloseTime` is due at that time the next day instead of reading Overdue at once, and one left open overnight stays overdue until it is closed.
