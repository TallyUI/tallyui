---
'@tallyui/connector-vendure': minor
---

The Vendure connector now rescales prices and order-history amounts from the store's `moneyStrategyPrecision` to the currency's minor units: a JPY store's ¥199.90 now reads ¥200, not ¥19,990. Each tax is the rounded gross less the rounded net. Use the new `vendureMoneyPrecision` reader at setup, pass the stored value as `moneyPrecision`, and call `checkVendureMoneyPrecision` on reconnect. Refunds and writes are unchanged in this release.
