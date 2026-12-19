---
"@tallyui/components": patch
---

The Where sold ring no longer wraps past a full circle when an app adds channel rows (such as storefront web orders) beyond the report's gross: the arcs, the ring's centre and the card's head figure all use the larger of the gross and the channel sum (TU#2847, a #2828 regression).
