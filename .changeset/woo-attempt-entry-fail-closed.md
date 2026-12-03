---
'@tallyui/connector-woocommerce': patch
---

Order edit: a gateway-attempt entry that stock WCPOS would not read (not an object, or no string `fate`) now counts as unreadable, so On hold is not offered on that order.
