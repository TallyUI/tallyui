---
'@tallyui/core': minor
'@tallyui/connector-woocommerce': minor
---

`ClosureReads.recount` gains two typed refusals: `approval_locked` when the store refuses further approval attempts for that name for now (WooCommerce answers 429 `wcpos_approval_locked`), and `invalid` when the store refuses the body (400 `rest_invalid_param`). The WooCommerce connector now returns these instead of throwing. A consumer that switches over `refused` exhaustively needs the two new cases.
