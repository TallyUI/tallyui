---
"@tallyui/core": minor
"@tallyui/database": minor
"@tallyui/connector-medusa": minor
---

Call `refreshStock(productIds)` on the stock runner to check selected products without reading the whole catalogue. Medusa implements the new optional `fetchForProducts` adapter method. If reads overlap, each row keeps the result of the read that started later.
