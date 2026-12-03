---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/components': minor
---

`@tallyui/core`: order.create version 14 is 13 plus a custom line's `custom.virtual?: true` and `custom.downloadable?: true`, informational facts that set the store product's flags (ADR-099, `docs/contract/order-create-v14.md`). `ServerCapabilities.customLineFacts` (`{ virtual?: true; downloadable?: true }`) lists the facts a server records, and `parseInfoCapabilities` reads it. `precheckCommand` refuses either fact below 14, and `payloadShapeErrors` accepts only the literal `true` on a custom line.

`@tallyui/pos`: `pos_orders` goes to schema version 26 (identity migration) and stores the facts; `ORDER_CREATE_MAX_VERSION` is 14. The till sends 14 only when the cap allows it and the store's `customLineFacts` lists every fact on the sale (pass `getCustomLineFacts` to `useOrderOutbox`; without it the till never sends 14, even when the cart offers the facts); otherwise it sends 13 or lower without the facts, keeps them stored, and the order view marks them not sent. `useSale().addCustomLine` takes `virtual` and `downloadable` and refuses one the store does not list with `CUSTOM_FACT_REFUSED`. A store on an older cap, such as a WooCommerce store below order.create 14, never offers the facts.
