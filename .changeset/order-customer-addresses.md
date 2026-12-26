---
'@tallyui/components': minor
'@tallyui/pos': minor
---

Changing the customer of a stored order can take the customer's addresses with it. Give the customer your picker hands to `onSelect` its `billingAddress` and `shippingAddress`, and `useOrderEdit` sends them in the same change, when the connector lists the address and the order lets it be written. Without them the order keeps the previous customer's address, as before. An empty address clears the order's. With another address the store may work out other taxes, so the order's total can change; WCPOS 2.0.6 and later refuses the change when taxes are on, the order has a refund and its tax location would move; before 2.0.6 such an order may be recalculated. The order keeps the previous customer's tax ids.
