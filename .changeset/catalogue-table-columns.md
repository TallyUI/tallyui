---
'@tallyui/pos': minor
'@tallyui/components': minor
---

`@tallyui/pos` adds the per-device app setting `catalogue.tableColumns` (`DEFAULT_CATALOGUE_TABLE_COLUMNS`, v2's table columns and lines under the name), which passes straight to `usePosProductColumns`.
`CatalogueSettingsForm` gains a Columns section, drawn with `onTableColumnsChange`: switches for the SKU, Barcode, Type and Stock columns and for the Stock, SKU, Barcode and Categories lines under the product name; Restore Default Settings also restores them.
