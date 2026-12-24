---
"@tallyui/pos": minor
"@tallyui/components": minor
---

A parked sale with a payment still in progress can be opened again after the store's settings changed. Before, it could be neither resumed nor discarded when its total or tax would come out differently. It now opens at the figures it was parked with, only to check, cancel or void its payments and park it. Everything else on it is refused with the new `SALE_SETTLE_ONLY`, and `useSale` returns `settleOnly`. A sale that holds only taken money is still not opened; that message now also says a manager can discard it. When the parked figures of a sale with a payment in progress cannot be rebuilt, `resume` answers the new `PARKED_PENDING_SETTINGS_CHANGED`, and `OrderManager.resumeOrder` rejects with it too.
