# paymentWithoutSession version 1: a payment that no register session took

Status: the contract for the last part of #3517 (ADR-107). A store that declares it is sent `payments[].noSession` on `order.create` and on the create part of `order.update`, at any version of either. No WooCommerce version declares it.

## Why

A cashier can take part of a sale while no register session is open, and complete the sale later in a session. That cash is not in the session's drawer as far as the till knows. The till therefore leaves the payment out of the session's expected cash and names it on the report. A store that is not told counts the payment in the session, and its expected cash is then too high.

`payments[].sessionId` (order.create 17) cannot say this: it names the session that took the payment, and here there is none.

## The capability

- `GET /tally/v1/info` answers `"paymentWithoutSession": 1` at the top level. Any other value is ignored and logged.
- It is a capability and not a version of `order.create`, because an order can have to go at an older version: a coupon without line shares, a custom line fact the store does not record, a sale from before the figures of version 3, an order sent before the store's versions were read, or one refused with `unsupported_version`. At a version number the field would be left out in each of these cases, and the store would silently differ from the till.

## The field

| Field | Kind | Values |
| --- | --- | --- |
| `payload.payments[].noSession` (optional) | instruction (honoured by recording) | `true` only; absent on a payment that has a `sessionId` |

`precheckCommand` in `@tallyui/core/server` refuses with `invalid_payload`:

| Payload | `error.data` |
| --- | --- |
| the field, at a server that does not pass `paymentWithoutSession: 1` | `{ "paymentWithoutSession": 1 }` |
| any value but `true` | none |
| the field beside a `sessionId` on the same payment | none |

The server passes `paymentWithoutSession: 1` to `precheckCommand` in the same release that puts it in `/info`. One without the other is a fault: in `/info` only, the server refuses every sale with the field.

A server never drops the field and accepts the rest. The till uses `error.data` to tell the cashier what happened and what to do.

## What the store does with it

Take a sale of 12.00: 5.00 cash taken with no session open, 7.00 cash taken in session S, completed in S. The float is 100.00.

| Figure of S | Rule | Example |
| --- | --- | --- |
| Expected cash, takings by method, held money | without the payment | 107.00 expected |
| Sales total | the closure's own `periodSalesTotalMinor` | 12.00 |
| Running total | the closure's own `perpetualSalesTotalMinor` | 12.00 higher |

- The store records the mark on the payment. `deriveSessionFigures` adds up the rows it is given, so the store leaves the payment out of the rows of expected cash. It still passes the order itself in `orders`, also when all its payments are marked, because the number of sales is counted from them.
- A marked payment never counts in the expected cash of a session, also not when the order names no session and a closure's `orderIds` lists it. The order's other payments follow the closed-session rule of `order-create-v17.md`.
- **The closure brings the sales total and the running total, and the store records them as they are.** A store that also works out sales itself counts each payment in one report only, the first one that had it. The whole sale in `payload.sessionId` is wrong in three cases:
  - a sale the store refused, completed again in a later session: what the first report already counted is not in the second;
  - an `order.update`: money the store already had is not new;
  - a late sale, which names a session that has closed and is not in that closure's `orderIds`: that closure's figures do not change.
- A refund lowers the expected cash of the session that gave the money back, whether or not the payment was marked. The till does the same.
- On `order.update` a payment the store already has keeps what was recorded with it. The mark counts for a payment the update brings.

## Before a store declares it

Run a sale like the one above on a real store of that platform and close the session. Then run one that the store refuses at first, close the session, and complete it again in a second session. In every closure expected cash, sales total and running total must agree between the till and the store. A store where only the expected cash agrees does not declare it: its sales total would be short for good.

## Limits

- **A store that declares it and later stops.** The till decides once, when the sale is completed, and does not ask again. A sale completed while the store declared it, and sent or sent again after it stopped, is refused. A server on `@tallyui/core` answers `invalid_payload` as above; the cashier is told to ask a manager, and Retry works once the store declares it again. A server that ignores fields it does not know accepts the sale and counts the payment in the session: its expected cash is then higher than the till's. #3559 has both cases.
- **A sale completed before the till knew the capability** has no mark and keeps the old figures.
