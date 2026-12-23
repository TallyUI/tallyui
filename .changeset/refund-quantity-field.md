---
'@tallyui/components': minor
---

`RefundForm` shows each line's refund quantity in a box that opens the quantity keypad, in place of the − / + stepper. A quantity above what is left to refund is refused with a message and changes nothing. The keypad needs a `PortalHost` from `@tallyui/primitives`, which the form's confirm step already needed. Tests that pressed the stepper's + must open the box first; `refund-qty-<line id>` still finds it.
