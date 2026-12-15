# order.create version 15: the cashier check id

Status: built in `@tallyui/core` (server checks) and sent by `@tallyui/pos`.

## Why

A store that verifies its cashier issues a check id. The till can echo it on the sale or refund so the store can match the two.

## The version

- **order.create 15 is 14 plus the optional `cashierCheckId`.** It is an opaque string of 1 to 255 characters, with no NUL. A server may set a tighter bound.
- **order.refund 3 is 2 plus the same field.** Neither command requires `cashierRef` when it carries a check id.
- Earlier versions refuse `cashierCheckId`. For `order.update`, the wrapped sale's `createVersion` must be at least 15 to carry it.
- The command fingerprint includes `cashierCheckId` when present. Omitting it leaves the payload unchanged.
- Lengths are counted as JavaScript string length (UTF-16 code units), like every other bound in the contract.

## The till

- `@tallyui/pos` sends 15 only when the sale stores an id, the store takes 15, and the sale meets order.create 12's terms; a sale with a custom-line fact goes at 15 only when its facts are sent too.
- Below 15 the till drops the id and sends the sale as before. Nothing goes on the attention list.
- A new sale sent at 15 that the store refuses as unsupported is resent without the id at the highest lower version its content allows (a sale that needs a version above the store's goes no lower, as before), and every later resend has the same fingerprint. `order.update` does not downgrade.

## When the store refuses the id

The store records the sale or refund and may return an applied result with `{ code: 'cashier_check_refused', cashierCheckId, reason }`.
Both strings are 1 to 255 characters. The store keeps the note; refusing the id never refuses the command or puts the order on the cashier's attention list.
A store sends `cashier_check_refused` only on a command that carried `cashierCheckId`: a till on an older core refuses a result with a warning code it does not know.
`reason` is at most 255 characters, so a store truncates a longer localized reason; a longer one makes the till treat the result as unreadable.
