---
'@tallyui/pos': patch
'@tallyui/core': patch
'@tallyui/connector-woocommerce': patch
---

A closure sends `openingFloat` only when the store's register contract is 4 (`contracts.register` includes 4), as closure.submit version 4. Below 4 it sends the 6.9.0 bytes again: 6.10.0 sent the float to every store, and a store that checks payloads strictly refused the closure. The WooCommerce connector advertises register contract 4 when register sessions are on, so its closures keep the float.
