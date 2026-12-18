---
'@tallyui/components': patch
---

The CustomerDropdown chip now names a sale with a selected customer by the person on the sale's addresses, as WCPOS v2's cart chip does: the billing first and last name, else the shipping name, with that name's initials. When neither address carries a name, the chip shows the customer's own name as before. Guest sales and the dropdown's rows are unchanged.
