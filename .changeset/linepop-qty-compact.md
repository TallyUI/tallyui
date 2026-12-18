---
'@tallyui/components': patch
---

The cart line's quantity popover in `commit="close"` mode is drawn at WCPOS v2's compact size: a 146 px panel with no padding (three 48 px cells inside its 1 px border), and the −/+ row, keypad and Done made of edge-to-edge 48 px cells. Keypad gains a `flush` prop for that keypad.
