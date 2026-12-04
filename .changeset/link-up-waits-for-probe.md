---
'@tallyui/database': minor
---

Link-up no longer ends `offline` at once: the tracker's new `linkUp$` asks a replication it feeds to pull, and the store's answer ends `offline`, as in v2's `use-online-status.web.tsx`. While the update-required latch is set, link-up still ends `offline` at once.
