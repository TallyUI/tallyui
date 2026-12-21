---
"@tallyui/pos": minor
"@tallyui/components": minor
---

Count the cash the store's order-pay page took before a session opened (WOO-ORDER-PAY). `useRegisterSession` returns `heldCashMinor`, and `actions.openSession` takes it: the opening float is the count less the held cash, and the waiting sales book to the new session. A count below the held cash is refused with `RegisterOpeningCountBelowHeldError`, and an amount that changed while the cashier counted with `RegisterHeldCashChangedError`. `OpenRegisterCard` states the held cash, asks for a full count, and passes the amount on. A host with its own opening screen must do the same, or opening is refused while cash is held. The session row moves to schema version 3 and keeps both figures, and the X and Z documents show them.
