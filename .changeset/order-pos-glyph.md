---
'@tallyui/components': minor
---

`PosIcon` draws WCPOS v2's "pos" storefront glyph, the same in every icon set, with its letters cut out so the background shows through. `OrderTableColumn` takes `hideHeader`: the head draws no text and `header` stays its accessible name. `useStoreOrderColumns` takes `createdVia(word)`, which returns `{ icon, label }`. The `created_via` column is now v2's 46 px centred column with no head text, and it draws the host's glyph for each word that host names. `OrderDetail`'s meta line now ends with a separator when `metaAccessory` draws, as in v2.
