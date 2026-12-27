---
'@tallyui/pos': minor
---

New `useWedgeRule` hook for an app with its own barcode key listener. Call it with the settings that listener uses, such as `useWedgeRule({ minChars: 4 })`, and the cart's keypads know its short scans: a scan of `4711` into an open quantity keypad closes it instead of setting the quantity to 4711. The hook listens to no keys itself.
