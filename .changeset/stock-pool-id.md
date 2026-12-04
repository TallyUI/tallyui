---
'@tallyui/core': minor
'@tallyui/pos': minor
---

`StockLevel` gains an optional `poolId` for stock shared by several variants (absent: the variant's own stock). With `preventOverselling`, `useSale` counts every cart line in the same pool against its quantity, so variants sharing one stock cannot oversell it. Pools are read through `stockFor`.
