---
'@tallyui/pos': minor
'@tallyui/core': patch
---

useStoreSettings adopts settings in the commit that returns them, so the tax index never runs ahead of the till's settings (#2386). The new optional `hold` keeps a sale's settings and the connector's index through context changes until `hold` is false or the connector instance changes.
