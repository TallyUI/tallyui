---
'@tallyui/components': patch
---

An on-screen keyboard no longer flips the catalogue, open sale tabs, cart, order detail and register side sheet to their phone layouts: they read the layout viewport through `useIsPhone`, as v2's device.ts does.
