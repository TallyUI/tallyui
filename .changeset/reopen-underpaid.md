---
'@tallyui/pos': patch
---

A sale the store refused with `underpaid` can now be reopened (`REOPENABLE_CODES`), as WCPOS v2 does for a short-paid order. Before this, it had no way out on the till: `underpaid` has not been requeueable since #1925.

The reopened sale carries every stored payment leg as `reopened`. A server-captured leg keeps its id and payment intent. The sale asks only for the shortfall, and completing it refuses with `finalize: underpaid` until that is tendered. `paid_back` and `store_order` still refuse as before. Store health offers Reopen for these rows through `REOPENABLE_CODES`, with no app change.
