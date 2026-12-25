# payment.outcomes version 1, and register contract 8: card payments decided later

Status: the contract for #1810. The till side is not released yet, and no store answers it yet. A till asks only a store that advertises it. The names and types below are final.

## Why

A store can accept an order while a card payment on it is not confirmed (`payment_capture_uncertain`), or while its capture failed (`payment_capture_failed`). The till leaves such a sale out of the sales count, takings and tax of its Z. Before this contract the till never learned what happened next, so money could arrive in the store's account and appear on no Z.

## The read

- **Capability:** `GET /tally/v1/info` lists `contracts["payment.outcomes"]: [1]`. Without it the till never asks.
- **Request:** `POST /tally/v1/payment-outcomes` with the till's usual credentials. It is a POST only because the list may not fit a URL.

```json
{ "payments": [{ "orderId": "order_01", "clientOrderId": "0195…", "clientPaymentId": "0195…" }] }
```

- 1 to 50 payments. All three ids are required strings. `orderId` is the store's order id; `clientOrderId` and `clientPaymentId` are the ids the till sent on `order.create`.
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
- The till reads an answer without a row for a payment it asked about as no news, the same as `unknown`.
- A later refund of a captured payment does not change its row: it stays `captured`.
- **It is a read.** Answering it never starts a capture, never releases a hold and never changes the order.
- 401 and 403 mean the credentials were refused, as on the other routes.

### What the till does with an answer

- It ignores a row that is malformed or for a payment it did not ask about, and every row of a payment that has two rows that differ. A failed request changes nothing.
- It asks about payments that are unconfirmed, and about failed ones whose hold is still open.
- It asks at start-up, when it comes back online, and every 15 minutes for 7 days after the sale. After that it asks only at start-up and when it comes back online. When one of those reads fails, the next 15-minute read asks about the older ones too.
- It never starts a capture and never releases a hold.

## The closure, register contract 8

Register contract 8 is 7 plus two optional fields on `register.closure.submit`. A store below 8 gets version 7, unchanged.

### `leftOut`

`{ "orderIds": string[], "paymentIds": string[] }`: what this Z left out because a card payment was failed or unconfirmed at the close. The ids are `clientOrderId`s and `clientPaymentId`s. The two lists do different things:

- **`paymentIds`** leave the takings of their own method.
- **`orderIds`** leave only the sales count and the tax. The order's other payments stay. In a split sale the cash was taken, so it stays in the cash takings and in the expected cash. A store that leaves out the whole order shows a difference in the drawer that is not there.

A sale named in `leftOut.orderIds` also stays in the closure's own `orderIds`. That list still names every sale of the session, counted or not.

Both lists are present when the field is, and can be empty. Ids are unique in a list, 1 to 64 characters. An absent field means the till does not say.

A store may ignore an id in `leftOut` that it can't match to a card payment its own reader took. It then counts that payment as usual, and the difference shows as variance. Otherwise `leftOut` would be a way to hide a cash shortage. The till's own Z does not change when a store does this.

### `latePayments`

Card payments of earlier, closed sessions whose answer came after those Zs. Each change is listed once, on the Z of the session that was open when the answer came, or on the next one. An answer that changes nothing has no line: a payment the Z left out that then failed, for example.

```ts
type LatePayment = {
  clientOrderId: string;
  clientPaymentId: string;
  sessionId: string;
  state: 'captured' | 'failed';
  amountMinor: number;
  saleCount?: 1 | -1;
  taxRates?: { ratePpm: number; code?: string; netMinor: number; taxMinor: number }[];
};
```

| Field | Required | Meaning |
| --- | --- | --- |
| `clientOrderId`, `clientPaymentId` | yes | The payment: the ids the till sent on `order.create`, 1 to 64 characters. A `clientPaymentId` is in the list once. |
| `sessionId` | yes | The closed session this line belongs to, 1 to 64 characters. It is the payment's own session, with one exception, below. |
| `state` | yes | The payment's answer when this Z was written: `captured` or `failed`. |
| `amountMinor` | yes | The change in that payment's takings, a whole number with its sign: above 0 when an earlier Z left the payment out and the money arrived, below 0 when an earlier Z counted it and the money was not taken. 0 when only the sale's count and tax change, so 0 comes only with `saleCount`. |
| `saleCount` | no | `1` or `-1`, only when the sale itself changes with this payment: `1` adds the sale to the sales count and its tax, `-1` takes it out. |
| `taxRates` | with `saleCount` | Present exactly when `saleCount` is, one row per rate, with the sign of `saleCount`, not of the amount. `[]` when the sale has no tax. `ratePpm`, `netMinor` and `taxMinor` are required whole numbers. `code` is optional. |

- Money is in the same units as the closure's other money.
- A sale with two unconfirmed cards changes with the last one decided. So a captured payment can carry `saleCount: -1`: the sale was counted, its other card failed, and this answer settles that the sale does not count. Never work out one sign from the other, or from `state`.
- `sessionId` names the payment's own session. A sale finished in a later session than its payment changes on the payment's line too.
- **The exception:** the sale changes, but none of its decided card payments has a closed session on this till's register. The line then has `amountMinor` 0, names the payment decided last, and `sessionId` is the session the sale was finished in. The line changes the sales count and tax of the late list, and no takings. The figures of the session it names stay as they are.
- `saleCount` and `taxRates` come only from the register the sale was finished on. When two registers each took a card of one sale, each lists its own card, and only the one that finished the sale lists the sale.
- An answer that changes after its line was sent (failed with the hold still open, then captured) is a new line with the other sign. A line already sent never changes.
- The till drops the whole list, and sends the closure without it, when a line breaks one of these rules: an id with a NUL character, a negative `ratePpm`, an empty `code`, or anything the table does not allow. A store may refuse a closure on the same rules.
- The till sets no limit on the length of the list, or of the `leftOut` lists. A store that refuses a list for its length refuses the whole closure.
- `[]` means there are none. An absent field means the till does not say.
- A payment whose session was closed by a till version before this contract is not sent when that till cannot tell what the Z counted. The till's own Z names it.

### What the store does with them

- **The session the payment belongs to:** leave the `paymentIds` out of the takings of their method, and the `orderIds` out of the sales count and tax. The figures then stay equal to that session's Z, also after a later capture.
- **The session that lists it:** show `latePayments` as a list of its own, with its own totals. It is never part of that session's card figure, sales count or tax.
- **Period totals:** the sessions' own figures plus the late lists count every sale once.
- **A payment that failed after its Z counted it** stays in that session's figures, as on its Z, and the late list takes it off. A failed payment in `paymentIds` is in no figure at all.
- **Words.** On the first session's page: "Left out of this report: card payments not confirmed at the close". On the second's: "Card payments decided after their session closed".
