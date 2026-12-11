---
'@tallyui/components': patch
---

A slot given `0` or `''` (for example from a host's `count && <X />`) now draws nothing, like `null`. Before, the bare value was rendered inside a View: on web a stray `0` showed up, and on native the app threw ("Text strings must be rendered within a <Text>"). This covers the header, footer, search, filter and other slots of `CartPanel`, `OrderSummary`, `PaymentMethodCard`, `ReceiptPreview`, `CheckoutLayout`, `POSLayout`, `SettingsLayout`, `OrderDetail`, `OrderList`, `ProductGrid`, `ProductList`, `ProductTable` and `RegisterOpenClose`, and the `ConfirmDialog` description.
