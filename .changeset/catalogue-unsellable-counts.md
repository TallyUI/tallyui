---
"@tallyui/components": patch
---

Catalogue counts only the products it can show. A search, category or filter that matches only unsellable products (for example Medusa drafts) now shows and announces its empty state. The matching count, `onResultsChange`, the product tally, and the category tiles and chips leave unsellable products out. Code scans and the variation drill are unchanged.
