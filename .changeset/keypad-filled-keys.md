---
'@tallyui/components': patch
---

Keypad keys are filled like WCPOS v2 (muted, no border) and take a new `face` prop: `cell` draws v2's unfilled panel key, which LinePopover now uses; the empty count amount's placeholder is drawn at normal weight. TenderPane now sits on a card surface, as in v2, so its filled keys keep an edge.
