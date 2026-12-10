---
'@tallyui/components': minor
---

The product parts now read their cashier-facing text through the i18n catalogue: stock labels, variant tiles, the variation picker, the in-cart badge, `ProductPrice`'s "was" and "from" text, the camera scan button and panel, and `ProductTable`. `defaultProductColumns` and `posProductColumns` accept an optional `t` (from `useT()`) in their options to translate the column headers; without it the headers stay English, and `useDefaultProductColumns` and `usePosProductColumns` pass it for you. English text is unchanged. The internal `STOCK_STATUS_LABELS` map is replaced by `STOCK_STATUS_KEYS`; the package index never exported either one.
