---
'@tallyui/connector-vendure': patch
---

Vendure product edit works when the store keeps money at a different precision from the currency, such as JPY or KWD at Vendure's default precision 2 (#2331). The product sheet reads the base price in the currency's own minor units (raw 19990 is 200 yen). A price change is checked against a fresh read and sent in the store's units, with the store's own stored price as `from`. A price the store cannot hold exactly, such as 1.234 KWD at precision 2, is refused without a request. Stores whose precision matches the currency are unchanged.
