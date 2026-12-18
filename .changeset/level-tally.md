---
'@tallyui/components': patch
---

Catalogue: in the category tiles browse the footer keeps a tally in every view, as v2 does: "Showing N of M" inside a category level or a search, "N options" inside a variations drill. A `footer` function now receives that tally as its prefix (still `undefined` outside the tiles browse). The All products tile and the All products back tile no longer draw a product count; a category's back tile keeps its count.
