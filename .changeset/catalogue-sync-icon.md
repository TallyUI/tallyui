---
'@tallyui/components': minor
---

`Catalogue` takes an optional `onSync` (and `syncing`): the catalogue footer row ends with v2's muted refresh icon button, labelled "Sync", as in WCPOS v2's "Showing 16 of 105 ⟳" products footer; a press calls `onSync`, and `syncing` turns the glyph and marks the button busy. With no tally and no host footer the row draws with the button alone at its right. Without `onSync` nothing new is drawn.
