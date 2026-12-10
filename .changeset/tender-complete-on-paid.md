---
"@tallyui/components": minor
---

`TenderPane` and `Tender` take `completeOnPaid` (default `false`), WCPOS v2's one-step checkout. When a leg the pane records leaves nothing due, the pane calls `sale.complete()` once. A refused or failed complete keeps every leg and shows Retry with the reason; Retry only calls `sale.complete()` again. Voiding or declining the leg that armed it cancels the automatic complete.
