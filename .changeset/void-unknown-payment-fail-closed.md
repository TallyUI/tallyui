---
'@tallyui/pos': patch
'@tallyui/components': patch
---

A server-terminal `unknown_payment` answer, and a `declined` answer to a cancel, no longer release a held leg (#1944). The leg stays held: the void reports `ok: false`, Check payment and collect report the payment state as unknown and keep the payment intent. After checking with the card provider, the cashier releases the leg by hand with Release payment, which asks for confirmation and names the payment intent.
