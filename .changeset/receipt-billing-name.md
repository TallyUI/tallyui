---
"@tallyui/pos": patch
---

The receipt names the sale's billing person, as WCPOS v2 does: the billing first and last name, else the shipping name, else the customer's name, else their email. This covers the first print, both reprints and the WCPOS receipt data, so a guest with a billing name is named on the receipt and a customer's sale prints the billing person.
