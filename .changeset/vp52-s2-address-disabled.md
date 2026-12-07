---
'@tallyui/components': minor
'@tallyui/pos': patch
---

`CustomerDropdown` and `AddressEditor` take `disabledReason`: it blocks adding and editing an address, with the reason as tooltip and accessibility hint, while Remove stays reachable so the address can always be cleared. `ShippingAddressFields` takes `disabled`. The `ADDRESS_ZONE_UNKNOWN` copy now tells the cashier to remove any payment entered before clearing the address, since Clear is refused while a payment is entered.
