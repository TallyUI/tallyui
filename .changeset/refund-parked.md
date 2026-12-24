---
"@tallyui/core": minor
"@tallyui/pos": minor
"@tallyui/components": minor
---

A refund that waits for a manager is no longer dropped when it is sent again and the store refuses the resend. Until now, "Check again" pressed by a cashier without the refund right could end the till's record of a refund the provider had paid, and a second refund could then pay the customer twice.

The till now ends such a refund only when the store says that it will never pay it, with the new optional `released: true` on a `rejected` command result. A first send that is refused ends as before. A resend that is refused without the mark keeps the refund, and `submitOrderRefund` answers `needs_admin`. A refund that had no answer yet then has the reason `resend_rejected`. One that was parked as `session_closed` gets the reason `resent` as soon as it is sent again, whatever the answer, so the notice no longer says "Not paid." about it.

While one refund of an order has no final answer, `submitOrderRefund` refuses another refund of that order on every store. Before, only stores with `readRefund` had this.

New: `releaseRefund` in `@tallyui/pos` and the `release` prop of `RefundNeedsAdminNotice` let a manager release such a refund by hand, with a typed reason and an audit record. The button only appears when the app passes a manager check.

Apps and stores should do five things when they take this version: set `released: true` when a refund is given up for good, answer a resend from the parked command before any other check, pass the manager check, attach a log sink to `registerFactsLogger` that takes `warn` entries and throws when it can't keep one, and give the refund after a release a new `clientRefundId`. Without the manager check a refund the store never releases keeps holding its order on the till. Without the sink the release is recorded only on the refund itself.
