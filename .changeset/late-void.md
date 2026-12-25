---
"@tallyui/pos": minor
"@tallyui/components": minor
---

Cash that was taken in an earlier, closed register session and is given back now is recorded as paid out in the open session. Until now the till only voided the payment, so the open drawer came up short by that amount and no report said why.

- **Pass `earlierCash: register.actions` to `useSale`.** Without it, cash of an earlier session can no longer be cancelled on a resumed sale: the till says to finish the sale and refund it. Pass it also when the store has register sessions switched off: such a cancel is then a plain void, as before. An app that never had register sessions is not affected.
- If your app already writes a paid-out for this case, for example in `beforeVoid`, take that out. The drawer would be short twice.
- The register's `actions` have three new functions, `returnEarlierCash`, `earlierCashReturned` and `sessionsOff`. The sale calls them; an app has no need to.
- `useSale` returns `isEarlierCash(id)` and `voidEarlierCash(id)`. `voidTender` refuses such a payment, and `voidRefusal` answers `'earlier_session'` for it.
- The payments list and the cancel-payment view say before the press that the cash was taken in another session.
- Only cash that the earlier session's close counted is paid out. A payment taken after that close is voided as before, with no movement.
- When a finished order already holds the payment, a leftover copy of that sale can't cancel it: nothing is recorded or voided, and the till says to refund the order. From then on, until the app restarts, that copy can't be completed into a second order: with `orders` passed to `useSale`, completing or resuming it clears it.
- When the cash was already given back but the payment is still on the sale, for example after a crash, completing the sale takes that payment off, says so and stops. `beforeVoid` and `afterVoid` don't run for it.
- The Undo of such a paid-out is refused, because its payment is voided.
