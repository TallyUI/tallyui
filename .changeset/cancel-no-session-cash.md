---
'@tallyui/pos': minor
'@tallyui/components': minor
---

Cash taken while no register session was open can now be given back later without leaving the drawer short. Once a closing report has named that cash, cancelling the payment, or discarding its parked sale with the cash given back, asks first and records a pay-out in the open session, so the count adds up. Discarding a parked sale now asks whether such cash was given back or kept, as it does for other cash. Cash that no closing report has named yet is cancelled as before on the register that took it. On another register the till refuses: "This cash was taken on another register. Give it back there, or close that register first."

For apps: `EarlierCash` has a new optional member `noSessionCash`, which the register's `actions` provide. `returnEarlierCash` takes `noSessionRegisterId` in place of `takenIn`, and can answer `'other_register'`. `voidRefusal` has the new reason `'other_register'`, and `EARLIER_CASH_OTHER_REGISTER` is exported. For such cash `voidTender` returns `false` until the register has answered, so ask through `voidEarlierCash` when `isEarlierCash` says so. `discardCash` now gives an amount for it, and `discardWithApproval` then needs the answer.
