---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
'@tallyui/pos': patch
'@tallyui/components': minor
---

The closure history shows the cashier's count note (#1218).

- `StoreClosure` gains an optional `countNote`, cleaned by `countNoteOf`.
- The WooCommerce connector reads it from the store's `breakdowns.variance_note`. A blind user's row has none.
- `storeClosureOf` carries a local closure's note, so a closure this till has not synced yet shows it too.
- `ClosurePanel` shows `Note · <note>` under the figures, as WCPOS v2 does. The line shows even when the store withholds the figures.
