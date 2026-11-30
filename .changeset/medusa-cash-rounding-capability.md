---
'@tallyui/connector-medusa': patch
---
connector-medusa reads `cashRounding: true` from `/tally/v1/info` into `ServerCapabilities.cashRounding`, so a Medusa store that carries order.create's `cashRoundings` switches on the till's cash rounding (ADR-094). Any other present value is ignored with a warning.
