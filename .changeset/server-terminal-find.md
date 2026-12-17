---
"@tallyui/core": minor
"@tallyui/pos": minor
---

Server terminal lookup by clientPaymentId (#2466, first part). `ServerTerminalClient` gains an optional `find(clientPaymentId)`, and an ok `ServerTerminalAnswer` may carry the server's `amountMinor`. When a held server card leg has no payment intent (the till went down between sending collect and the first answer) and the app's client has `find`, the server terminal driver's `settle` reads the payment through it once; without `find` nothing changes. A `find` answer of `unknown_payment` sets `notFound` on `PaymentStateUnknownError` only when the leg id's UUIDv7 time is at least 60 s old when the answer arrives, so a collect the server is still processing is never read as no payment. A captured result reports the server's amount when the answer carries one; `settleTerminalLeg` records an intent learned this way before it bars capture. The restore lookup, the Release gating and the amount fact follow in the next part.
