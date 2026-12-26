---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/connector-woocommerce': minor
'@tallyui/connector-vendure': minor
---

A till that picks a register now continues the store's closure numbers and running totals instead of starting at 1. Registers from `listRegisters` can carry `counters`, and the WooCommerce connector fills them in. Pass the whole register to `bindRegister`: with only the id and name, nothing changes. For a register that is already picked, call the newly exported `adoptStoreCounters` at start-up and on reconnect. On WooCommerce, the till also takes the store's counters when a closing report comes back with another number or is refused for its number, so the next report has the right number. The first closing report after the update can therefore jump to a higher number, with higher running totals. A closing report without breakdowns no longer stops the renumbering of the others.
