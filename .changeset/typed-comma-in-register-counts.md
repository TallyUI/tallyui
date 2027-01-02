---
"@tallyui/components": patch
---

The opening count, the closing count and the recount read a typed comma such as "100,00" when no money format is set, and the keypad continues from it. An amount that cannot be read now says "Enter a valid amount." under its field; before, the button stayed grey without a reason. Another tender whose field holds only spaces is not counted.
