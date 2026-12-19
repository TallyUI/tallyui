---
"@tallyui/components": patch
---

Cart and charge lines draw their name and amounts at v2's body size (`text-base`, 14 px); the struck regular price uses `leading-tight` so the densest row keeps its height, and the Total column drops its left padding (as v2's) with Item keeping 4 px on its right, so a 300 px cart still holds the item name on one line.
