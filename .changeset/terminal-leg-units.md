---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A terminal leg can carry a per-item split pick: `collectTerminalLeg` takes `units`, and the tender pane's Send is no longer blocked by a pick. It sends the pick's amount and units, and a decline or cancel puts the pick back (#1702).
