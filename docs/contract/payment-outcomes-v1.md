# payment.outcomes version 1, and register contract 8: card payments decided later

Status: written with the till side of #1810. No store answers it yet. A till asks only a store that advertises it.

## Why

A store can accept an order while a card payment on it is not confirmed (`payment_capture_uncertain`), or while its capture failed (`payment_capture_failed`). The till leaves such a sale out of the sales count, takings and tax of its Z. Before this contract the till never learned what happened next, so money could arrive in the store's account and appear on no Z.

## The read

- **Capability:** `GET /tally/v1/info` lists `contracts["payment.outcomes"]: [1]`. Without it the till never asks.
- **Request:** `POST /tally/v1/payment-outcomes` with the till's usual credentials. It is a POST only because the list may not fit a URL.

```json
{ "payments": [{ "orderId": "order_01", "clientOrderId": "0195…", "clientPaymentId": "0195…" }] }
```

- 1 to 50 payments. `orderId` is the store's order id; `clientOrderId` and `clientPaymentId` are the ids the till sent on `order.create`.
- **Answer:** HTTP 200 and one row for each payment asked, in any order:

```json
{ "payments": [
  { "clientOrderId": "0195…", "clientPaymentId": "0195…", "state": "captured" },
  { "clientOrderId": "0195…", "clientPaymentId": "0195…", "state": "failed", "holdReleased": true },
  { "clientOrderId": "0195…", "clientPaymentId": "0195…", "state": "unknown" }
] }
```

| `state` | Meaning | Final |
| --- | --- | --- |
| `captured` | The store has the money for this payment. | yes |
| `failed`, `holdReleased: true` | The money was not taken, and the hold on the customer's card is gone. | yes |
| `failed`, `holdReleased: false` | The money was not taken, and the hold is still open. It can still become captured or released. | no |
| `unknown` | The store can't say yet, or does not know the payment. | no |

- A store that may still retry the capture answers `unknown`.
- A store that does not find the order or the payment answers `unknown`, never `failed`.
- A later refund of a captured payment does not change its row: it stays `captured`.
- **It is a read.** Answering it never starts a capture, never releases a hold and never changes the order.
- 401 and 403 mean the credentials were refused, as on the other routes.

### What the till does with an answer

- It ignores a row that is malformed or for a payment it did not ask about, and every row of a payment that has two rows that differ. A failed request changes nothing.
- It asks about payments that are unconfirmed, and about failed ones whose hold is still open.
- It asks at start-up, when it comes back online, and every 15 minutes for 7 days after the sale. After that it asks only at start-up and when it comes back online.
- It never starts a capture and never releases a hold.

## The closure, register contract 8

Register contract 8 is 7 plus two optional fields on `register.closure.submit`. A store below 8 gets version 7, unchanged.

### `leftOut`

`{ "orderIds": ["…"], "paymentIds": ["…"] }`: what this Z left out because a card payment was failed or unconfirmed at the close. The ids are `clientOrderId`s and `clientPaymentId`s. The two lists do different things:

- **`paymentIds`** leave the takings of their own method.
- **`orderIds`** leave only the sales count and the tax. The order's other payments stay. In a split sale the cash was taken, so it stays in the cash takings and in the expected cash. A store that leaves out the whole order shows a difference in the drawer that is not there.

Both lists are present when the field is, and can be empty. An absent field means the till does not say.

### `latePayments`

Card payments of earlier, closed sessions whose answer came after those Zs. Each is listed once, on the Z of the session that was open when the answer came, or on the next one.

| Field | Meaning |
| --- | --- |
| `clientOrderId`, `clientPaymentId` | The payment. |
| `sessionId` | The closed session the payment belongs to. |
| `state` | `captured`: that session's Z left the payment out, and the money has arrived. `failed`: an earlier Z counted it, and the money was not taken. |
| `amountMinor` | Above 0 for `captured`, below 0 for `failed`. |
| `taxRates` | Only when the sale itself is decided with this payment: `{ ratePpm, code?, netMinor, taxMinor }` per rate, with the sign of the amount. |

- Money is in the same units as the closure's other money.
- A sale with two unconfirmed cards gives its tax with the last one confirmed.
- An answer that changes later (captured, then failed) is a new line with the other sign. A line already sent never changes.
- An absent field means there are none.

### What the store does with them

- **The session the payment belongs to:** leave the `paymentIds` out of the takings of their method, and the `orderIds` out of the sales count and tax. The figures then stay equal to that session's Z, also after a later capture.
- **The session that lists it:** show `latePayments` as a list of its own, with its own totals. It is never part of that session's card figure, sales count or tax.
- **Period totals:** the sessions' own figures plus the late lists count every sale once.
- A failed payment is never card money taken.
- **Words.** On the first session's page: "Left out of this report: card payments not confirmed at the close". On the second's: "Card payments decided after their session closed".
