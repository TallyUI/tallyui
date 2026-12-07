---
'@tallyui/core': minor
---

A refund result may carry `ownPaymentMinor`: the part of `totalMinor` refunded to a payment the store took itself, outside every till tender (a web order paid online, refunded at the till). `parseCommandResult` accepts it, keeps it and checks that `byMethod` plus `ownPaymentMinor` sum to `totalMinor`; `deriveSessionFigures` and the till's register figures never count it. Results without it parse as before. (#1914)
