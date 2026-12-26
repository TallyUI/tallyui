---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/connector-woocommerce': minor
---

A connector can say that its store cannot let another till take over an open register: `registerTakeOver: false` in its capabilities. The WooCommerce connector says so, because WCPOS refuses such an opening again. `useRegisterSession` then gives `conflict.canTakeOver` as false, `actions.takeOver()` refuses without writing anything, and the message for a register that is open elsewhere only offers another register. Hide your Take over button when `conflict.canTakeOver` is false. `RegisterSessionConflictError` takes an optional `canTakeOver` argument, true when left out.
