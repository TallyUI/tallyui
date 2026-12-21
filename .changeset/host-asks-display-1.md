---
"@tallyui/components": minor
---

Four display fixes that follow WCPOS v2:

- `MovementSheet` shows its reasons as equal tiles, two per row on a phone and three elsewhere.
- `OrderStatus` gains `'partially-refunded'`, shown as "Partially refunded" with the warning dot. The host decides when to pass it.
- `BarcodeInputSources` shows "None" beside Direct connection at every width, not only from 1024 px.
- `CustomerDisplaySettings` shows the pairing code in a muted panel and, by default, the minutes left on it instead of a clock time. A host that passes `formatTime` keeps its "Expires at" sentence.
