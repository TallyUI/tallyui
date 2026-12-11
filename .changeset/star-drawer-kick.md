---
'@tallyui/pos': minor
---

Star printers can take a standalone cash-drawer kick. `canOpenDrawer` now accepts a profile whose `language` is `'star-prnt'` or `'star-line'`; until now it refused it. For those profiles `openDrawerJob` sends the Star pulse (`ESC BEL`, pin 2 or pin 5), as WCPOS v2 does. An ESC/POS profile still gets the same bytes as before. The system dialog still cannot open a drawer.
