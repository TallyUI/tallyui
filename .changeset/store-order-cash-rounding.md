---
'@tallyui/core': minor
'@tallyui/pos': minor
---

`StoreOrder` gains an optional signed `cashRoundingMinor` (ADR-094), already counted in `totalMinor`. A store-sourced reprint shows it as the Rounding row, the WCPOS template prints it as a tax-free Rounding fee, and `reportOrderFromStoreOrder` carries it as `roundingMinor`, so a rounded cash sale read back from the store adds up. Connectors set it when the store records the till's rounding.
