---
'@tallyui/components': patch
---

CustomerPicker: its search label and "Name or email" placeholder, Remove customer, Guest, the offline and no-results lines, and the New customer, Save Customer and Cancel buttons now come from the components catalogue (6 new `customer_picker.*` keys; `common.search_customers_label`, `common.guest` and `common.cancel` reused), so a locale can translate them. The English is unchanged.
