---
'@tallyui/connector-vendure': minor
---

The Vendure connector now rescales prices and order-history amounts from the store's `moneyStrategyPrecision` to the currency's minor units: a JPY store's ¥200 no longer reads as ¥19,990. Use the new `vendureMoneyPrecision` reader at setup, pass the stored value as `moneyPrecision`, and call `checkVendureMoneyPrecision` on reconnect. Refunds and writes are unchanged in this release.
