---
'@tallyui/components': patch
---

Label-value and list separators now come from the catalogue, so a locale can change them:
- `JsonTree` toggles use `json_tree.toggle_label`.
- `VariantTile`'s label uses `common.list_separator`.
- `Receipt` row names, customer tax ids and line attributes use `receipt.label_value`.
- The `Catalogue` variation filters use `pos_products.variation_filter_label`.

The English text is unchanged.
