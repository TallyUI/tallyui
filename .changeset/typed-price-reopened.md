---
'@tallyui/pos': minor
---

A price the cashier typed now also stays on a sale the store refused and the till reopened. Before, it went back to the catalogue's price once the sale was switched away from and back. Sales completed before this update still go back to it. `useSale().setUnitPrice` takes a new option, `{ typed: false }`, for an app that sets a price nobody typed: that price moves to today's price when the sale comes back, unless the cashier typed one on that line before.
