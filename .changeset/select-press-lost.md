---
'@tallyui/primitives': patch
---

A press on a `Select` row in the moment after the rows appear is no longer lost. Until now such a press could call the `onValueChange` of the render before the rows were there. In `CustomerPicker` and `CustomerSelect` that handler did not know the customer yet, so nothing was chosen and no error showed. The press now calls the latest `onValueChange`. The other primitives that take a value and a change handler, such as `Combobox`, `Dialog` and `Switch`, get the same fix.
