---
'@tallyui/pos': minor
---

WOO-ORDER-PAY 3d1: the order-pay journal moves into its own local collection, `order_pay_journal` (`addOrderPayJournalCollection`, `createOrderPayStore`). The collection also holds a pushed sale's link: its record uuid and store order. There is a read-only link reader for the outbox and till, including `links.all()`, and a writer that only the order-pay leg uses. `finalizeOrder` takes a pushed sale's `recordId` and builds the zero-payment push form with `forPush`. Nothing pushes yet, and a sale that is never pushed is unchanged. `pos_orders` is not touched.
