---
"@tallyui/pos": minor
"@tallyui/components": minor
---

A register can open when the cash the store's order-pay page took is not all in the drawer (WOO-ORDER-PAY). The first count below the held cash is still refused. `OpenRegisterCard` then names the count, the held cash and the shortfall, and its button reads "Open €1.00 short"; a second press with the same count opens the session with no float, and the shortfall shows as the session's variance at the close. A host with its own opening screen passes `acceptBelowHeld: true` to `actions.openSession` once the cashier has accepted the shortfall. The session keeps the counted and the held amount.
