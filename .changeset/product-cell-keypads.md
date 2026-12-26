---
'@tallyui/components': patch
---

On the web, the products screen's stock and price cells, and the same fields in the product edit sheet, open a keypad instead of being text fields. A number is saved once, when the keypad closes; Escape drops it. The Barcode column is a little wider. The app must mount a `PortalHost`, as for the cart's keypads. The cart's keypads no longer take a key pressed with Ctrl, Cmd or Alt, nor a key that is part of an input method's word, and Space on a focused button presses that button.
