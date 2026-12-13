---
"@tallyui/connector-vendure": patch
---

An empty `stockLocationId` now counts as unset: stock sums every location instead of showing every tracked variant sold out. A host that stores an unset till location as an empty string sees real stock again.
