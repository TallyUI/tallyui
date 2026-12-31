---
"@tallyui/pos": minor
---

A new sale that takes a payment while no register session is open is now kept. Before, it was stored nowhere: when saving the finished sale failed and the page was loaded again, the cash was in the drawer and the till had no record of it. The sale is now on the parked list with its payment, under the cashier's name, and `demoted` names it, so `Cart` shows its notice. The next closing report names the payment as taken without a register session; it is in no takings and not in the expected cash.

This needs both `drafts` and `orders` on `useSale`. An app that shows its own parked list must not leave out copies with an `open` mark, and an app that lists only the cashier's own sales should show other cashiers' sales somewhere too, or the notice points at a sale the cashier cannot find. Such copies stay on the device after going back to an older version, which lists them as parked sales.
