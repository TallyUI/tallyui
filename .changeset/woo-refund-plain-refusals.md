---
'@tallyui/connector-woocommerce': patch
---

A refund the store refused outright no longer blocks further refunds of that order. That is the case when the login may not refund, the order is gone, or WCPOS Pro is off. The refund stays ready to send again. A refund whose first answer was lost stays held, as before.
