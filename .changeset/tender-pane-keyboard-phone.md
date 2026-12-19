---
'@tallyui/components': patch
---

An on-screen keyboard no longer flips the tender's payment method tiles to the phone's two columns: `TenderPane` reads the layout viewport through `useIsPhone`, as v2's device.ts does.
