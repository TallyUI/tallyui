---
'@tallyui/components': patch
---

The report period trigger, the orders checklist row, the closure correction's actor line and the top products share line read their joins from the catalogue (`date_range.trigger`, `orders_checklist.time_cashier`, `closure_panel.actor_approved`, `sales_cards.share_sold`), so a locale can change their order and separator.
