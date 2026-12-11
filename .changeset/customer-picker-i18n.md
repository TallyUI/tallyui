---
'@tallyui/components': minor
---

CustomerDropdown and CustomerSelect: the chip's label and accessible name, Guest, Select Customer, the search field's label and placeholder, the offline line, the address pin's label and CustomerSelect's default placeholder now come from the components catalogue (6 new keys; `common.guest`, `common.search_customers` and `pos_cart.edit_customer_address` reused), so a locale can translate them. The English is unchanged, and a given `placeholder` still wins.
