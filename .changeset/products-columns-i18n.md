---
'@tallyui/components': patch
---

`productsScreenColumns` now takes an optional `t` (from `useT()`) and uses it for its headers; without one, the headers come from the bundled English catalogue. `useProductsScreenColumns` passes the provider's `t` itself. The variation count under the product name and the read-only Manage switch now follow the provider's language. One new key: `products_screen.stock_status`. English text is unchanged.
