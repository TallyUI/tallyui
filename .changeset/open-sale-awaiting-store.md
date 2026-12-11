---
'@tallyui/pos': minor
'@tallyui/components': minor
---

`OpenSaleTabs` shows a sale that waits for the store to confirm it, as WCPOS v2 does. `OpenSale` gains an optional `awaitingStore` that the app sets from its upload queue; `openSales` leaves it unset. Such a tab reads "Paid · awaiting store", or "Awaiting store · {due} due" while a balance remains. It shows this ahead of Partly paid, with no total or age, on a warning chip when the tab is inactive and as muted text on the open tab. New catalogue keys: `pos_checkout.chip_paid_awaiting_store` and `pos_checkout.chip_awaiting_store_due`.
