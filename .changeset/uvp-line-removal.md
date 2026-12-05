---
'@tallyui/pos': minor
'@tallyui/components': patch
---

A till sale the store refused with unknown_variant can lose a whole line after it is reopened: useSale.remove refuses REOPEN_LAST_LINE, REOPEN_COUPON_LINES, REOPEN_SERVER_LEG or REOPEN_LEG_NOT_REFUNDABLE when the desk's rules forbid it, re-derives the cash rounding, and scales a fixed cart discount pro rata; complete() refuses REOPEN_SESSION_CLOSED unless every leg is in the open session. useSale takes an optional paymentMethods. A successor that paid money back cannot be reopened again (paid_back).
The cash rounding is re-worked whenever what was paid exceeds the new total, and a rounding that would ask for more than was paid is capped at what was paid, so nothing is paid back.
A reopened sale whose till's cash rounding changed after it was paid refuses with REOPEN_ROUNDING_CHANGED instead of failing at finalize.
