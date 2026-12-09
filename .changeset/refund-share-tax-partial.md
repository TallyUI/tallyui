---
'@tallyui/components': patch
---

`RefundForm`: an own-payment-only emptying refund that carries a `remainderShareMinor` now passes no `extra.tax`, so the Z flags that refund's tax as partial instead of recording a tax that ignores the share (#2029).
