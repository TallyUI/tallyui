---
'@tallyui/components': patch
---

A slot given `0`, `''` or `false` (for example from a host's `count && <X />`) now draws nothing, exactly like `null`.

Before this change:
- a bare `0` was rendered inside the slot's View, so the web showed a stray "0" and native threw ("Text strings must be rendered within a <Text>");
- `''` only made react-native-web log a warning;
- `false` drew an empty wrapper in `NavDrawer`'s footer.

Slots covered:
- `CartPanel`: `header`, `footer`, `afterItems`, `emptyState`
- `OrderSummary`: `header`, `footer`
- `PaymentMethodCard`: `icon`
- `ReceiptPreview`: `headerSlot`, `footerSlot`
- `CheckoutLayout`, `POSLayout` and `SettingsLayout`: `headerSlot`
- `OrderDetail`: `customerSlot`, `paymentSlot`, `footerSlot`, `metaAccessory`
- `OrderList`: `headerSlot`, `emptyState`
- `ProductGrid`: `searchSlot`, `filterSlot`, `footerSlot`, `emptyState`
- `ProductList`: `searchSlot`, `filterSlot`, `emptyState`
- `ProductTable`: `searchSlot`, `filterSlot` (both placements), `emptyState`
- `RegisterOpenClose`: `cashCountSlot`, `notesSlot`
- `Catalogue`: `searchAccessory`, `rowsSlot`, `footer` (`0` is now refused as well)
- `NavDrawer`: `footer`
- `ConfirmDialog`: `description`
