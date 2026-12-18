---
"@tallyui/components": patch
---

The keypad's backspace key now draws a thin delete-key icon, as WCPOS v2 does, instead of the font glyph ⌫. This applies to the line price popover, the register count, open and movement keypads, and the tender pane. The new `BackspaceIcon` (generic name `backspace`) is in all three icon sets. Hugeicons has no backspace glyph, so it uses Tabler's, as v2 does. `KeypadKey` gains an optional `icon`, drawn at 18 px in place of the text.
