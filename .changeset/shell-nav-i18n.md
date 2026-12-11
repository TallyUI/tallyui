---
'@tallyui/components': patch
---

`NavRail` and `NavDrawer` now read their accessible names from the components catalogue, under 3 new `shell_nav.*` keys: the "Main" navigation landmark, the drawer's "Menu" dialog and its "Close menu" backdrop. The English names are unchanged, so tests and assistive tech that find them by name keep working.
