---
'@tallyui/components': patch
'@tallyui/pos': patch
---

CheckoutTitle (and so Cart's checkout title), the ParkedSales row time and the Catalogue variant chooser's "stock as of" time now follow the I18nProvider language instead of the device locale; an explicit CheckoutTitle `locale` still wins. `receiptTemplateData` (and `renderReceiptHtml`, `encodeEscPos`) take a `locale` option (`en_US` or `en-US`) for the default receipt date; an invalid one falls back to the device default, and a `formatDate` you pass still wins. `renderStoreReceiptTemplate` passes `context.store.locale` on the tallyui data model.
