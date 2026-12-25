---
"@tallyui/pos": minor
"@tallyui/components": minor
---

Discarding a parked sale asks whether its cash was given back, and the drawer follows the answer.

- `useParkedSales(drafts, { cash: { earlierCash: register.actions, orders, currency } })` has a new `discardCash(id)`: the amount to ask about, or null. `discardWithApproval` takes the answer as `cash: { answer: 'given_back' | 'kept', amountMinor }` and refuses without one when there is a question.
- "Given back" records cash of a closed session as paid out in the open one, with the same movement a cancel makes, so it is never paid out twice. Cash of the open session is taken off its takings. "Kept" records nothing.
- A register close waits for such a discard, and one asked for during a close is refused. A sale that was resumed in the meantime is not discarded, and the till says so when the manager had answered the question.
- `<ParkedSales>` takes `discardCash`, asks the question with no answer picked, and passes the answer as the second argument of `onDiscard`.
- The close and its document show how much was given back and how much was kept.
- Pass both parts together: the `cash` option to `useParkedSales` and its `discardCash` to `<ParkedSales>`. With the option alone the dialog can't ask, and a sale that holds cash can't be discarded.
- Cash that names no session, is in another currency than the register's or is on a locked payment is not asked about, as before.
- Without the new option nothing changes: the sale is discarded without a question and nothing is recorded as paid out.
