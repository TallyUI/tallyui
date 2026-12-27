---
'@tallyui/connector-woocommerce': patch
---

A refund the store refuses outright on its first send no longer blocks further refunds of that order. That is the case when the login may not refund, the order is gone, or the store has no refund route, for example because WCPOS Pro is off. The refund can go again. Before an app sends it again, it must show the cashier any refund of the same line made in between: the store would pay both. A refund whose first answer was lost stays held, as before.
