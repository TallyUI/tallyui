---
'@tallyui/core': minor
'@tallyui/connector-medusa': minor
'@tallyui/components': minor
'@tallyui/pos': patch
'@tallyui/connector-vendure': patch
---

Barcode is a product edit field. `ProductEditSnapshot` gains an optional `barcode: { value: string | null }` (the platform's own barcode field, never a fallback to EAN or UPC) and `ProductEditChange` gains `{ field: 'barcode', from, to }`; core refuses an empty or untrimmed value, and `null` clears the barcode.

Medusa reads and writes a variant's raw `barcode` (`POST /admin/products/:id/variants/:variant_id`). A 400, such as the store's duplicate barcode refusal, comes back as refused with the store's message; a 403 is forbidden. The snapshot offers the barcode whenever the variant response carries the field, even when no price binds.

The Products screen columns take an opt-in `barcode` option that adds a Barcode column after the name. A single-variant row edits its barcode inline: it saves on blur or Enter, trims the value, saves an emptied box as no barcode, and on a refusal puts the old barcode back and shows the store's message. A row with more than one variant, or a host that passes `readOnly`, shows the barcode as plain text.

`useProductEdit` reads a barcode change's current value like a SKU's, and Vendure never offers a barcode edit.
