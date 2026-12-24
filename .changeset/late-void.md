---
"@tallyui/pos": minor
"@tallyui/components": minor
---

Cash that was taken in an earlier, closed register session and is given back now is recorded as paid out in the open session. Until now the till only voided the payment, so the open drawer came up short by that amount and no report said why.

- **Pass `earlierCash: register.actions` to `useSale`.** Without it, cash of an earlier session can no longer be cancelled on a resumed sale: the till says to finish the sale and refund it. An app that has no register sessions is not affected.
- If your app already writes a paid-out for this case, for example in `beforeVoid`, take that out. The drawer would be short twice.
- The register's `actions` have two new functions, `returnEarlierCash` and `earlierCashReturned`. The sale calls them; an app has no need to.
- `useSale` returns `isEarlierCash(id)` and `voidEarlierCash(id)`. `voidTender` refuses such a payment, and `voidRefusal` answers `'earlier_session'` for it.
- The payments list and the cancel-payment view say before the press that the cash was taken in an earlier session.
- The Undo of such a paid-out is refused, because its payment is voided.
