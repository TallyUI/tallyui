---
'@tallyui/components': patch
---

Keypad draws its filled keys (`face="key"`, not `flush`) at the scale's tile height on a wide window: 64 px at Regular, 56 px Compact, 80 px Spacious, as WCPOS v2's Keypad `fit="tile"`. On a phone they keep the 44 px floor, as v2's `fit="shrink"`. LinePopover's cell keys and flush keys are unchanged.
