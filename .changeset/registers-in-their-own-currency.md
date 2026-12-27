---
'@tallyui/core': minor
'@tallyui/pos': minor
'@tallyui/components': minor
'@tallyui/connector-woocommerce': minor
'@tallyui/connector-vendure': patch
---

On a WooCommerce site with WCPOS Pro stores, each register and closing report is now read against its own store, not the first one. Money in another currency is left out and never converted: the register or report says why in `currencyMismatch`, the closures screens show the reason and how many reports their sums leave out, and such a report cannot be recounted. A register whose store has another currency cannot be picked, and a till already bound to one is stopped at its next opening. When the currency cannot be told, the till opens and sells but does not use the store's totals. At a site with Pro stores the running totals no longer come with `listRegisters`. The new optional connector method `registerTotals` reads them and gives them only when all of the register's reports are in the till's currency. Pass the bound register's row to `useRegisterSession` as `storeRegister` and `registerTotals` as `readStoreTotals`, each row's `currencyMismatch` to `RegisterPicker`, and `onChooseRegister` to `OpenRegisterCard`. The two running totals in `RegisterInfo.counters` are now optional. A closing report whose running totals add up another currency too comes without them, and `StoreClosure.runningTotalsMismatch` says why: `other`, `unknown`, `missing_report` when a report number is not in the store's list, or `too_many` for a register with more than 1,000 reports. A site without Pro stores works as before, but for one more read before a recount is sent.
