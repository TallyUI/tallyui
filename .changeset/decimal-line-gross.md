---
'@tallyui/pos': minor
---

lineGrossMinor and addQuantities (ADR-091 decision 3): a line's gross is computed on BigInt units of 10^-6 and rounded once, half away from zero. The order builder takes `allowDecimalQuantity` (off by default) so a part quantity can enter a line; whole-number quantities give the same figures as before.
