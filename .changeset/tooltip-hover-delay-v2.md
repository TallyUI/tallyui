---
'@tallyui/primitives': minor
---

Tooltip hover now waits 700 ms by default, as WCPOS v2 does on web (Radix's default), and a re-hover within 300 ms of the same tooltip closing opens at once. Pass `delayDuration={0}` to open at once as before.
