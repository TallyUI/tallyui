---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A sale the store refused because of its time can be sent. When the store's only complaint is the sale's time (before 2020, or more than 24 hours ahead of the store), Retry now sends the sale with the time of the Retry. Before, every Retry sent the first time again and the sale stayed refused. Sales refused before this version are sent the same way.

- The till keeps the first time: receipts, its own reports and the closing report don't change. **The store's reports show the sale on the day of the Retry, not on the day it was taken.**
- A sale sent as `order.create` 12 or later normally also carries the first time, as the order meta entry "Till clock at sale". It goes without it when the sale already has 50 entries or its own entry of that name, and when it has part quantities and coupons that are sent as codes only.
- The orders list names the cause and asks the cashier to set the date and time on the device first.
- `isTimeRefusal(error)` is new and tells such a refusal from any other.
- The orders schema is now version 39. This is one-way: an app rolled back to an earlier version can't read the orders.
