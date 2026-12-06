---
'@tallyui/components': minor
---

`MovementSheet` takes `keypad` to show v2's Pay in / Pay out keypad, which edits the same amount as the typed field. The decimal key appears only for currencies with decimal places, uses the store's decimal separator, and the keypad refuses digits beyond the currency's precision. `RegisterPanel` passes this option through as `movementKeypad`. Without it, nothing changes.
