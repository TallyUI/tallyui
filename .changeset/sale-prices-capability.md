---
'@tallyui/core': minor
'@tallyui/components': minor
'@tallyui/connector-vendure': minor
---

Catalogue drops the On Sale chip and ignores its filter when the optional `salePrices` trait is `false`. The Vendure connector sets it to `false` because Vendure applies promotions at the order level.
