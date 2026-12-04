---
'@tallyui/pos': patch
---

`isValidQuantity(q, true)` accepts every six-place quantity below 2^33; it refused about half of them from 16384 upward (e.g. 16384.000015). A decimal quantity of 2^33 (8589934592) or more is refused, since from there one number can stand for two six-place decimals; whole quantities are unchanged.
`lineGrossMinor` and `addQuantities` take a quantity's micro-units from its shortest decimal, so they are exact for every decimal quantity they accept.
