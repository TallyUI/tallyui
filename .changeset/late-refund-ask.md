---
"@tallyui/pos": minor
"@tallyui/components": minor
---

Opening the register asks about a cash refund that is on no session's report.

- A refund the store answered while no session was open was on no report. `useRegisterSession` now lists it in `unlistedRefunds`.
- `OpenRegisterCard` asks "Was this refund paid out already?" for each one with cash, with no answer picked, and opens the register only when all are answered.
- `openSession` takes the answers as `lateRefunds`. With "paid_out" the drawer does not change and the Z report lists the refund with the closure it belongs to. With "not_yet" the cash comes off this session's expected cash. A refund without cash is only listed.
- `openSession` throws the new `RegisterLateRefundsChangedError` when the refunds changed since the cashier answered.
- The closure has a new breakdown, `noted_late_refunds`; the Z report and `ClosureSheet` print it with the sentence of `notedLateRefundNote(rows)`.
- A refund answered for a session that was then taken over or abandoned is asked about again at the next opening.
- Without `lateRefunds`, `openSession` works as before.
- Refund records move to schema version 3. After an app rollback the older version does not see records stored at version 3.
