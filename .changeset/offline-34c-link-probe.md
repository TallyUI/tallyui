---
'@tallyui/database': minor
---

Offline 34c: a link-down now pulls an idle replication once, so a store answer can end a wrong `offline`. While `offline`, a transient pull failure retries within the new `linkProbeMs` option (default `retryTime`) instead of backing off toward 5 minutes; a failing push, which waits the same retry time, follows it. A pull answer that ends `offline` no longer triggers a second link-up pull. Known gap: a retry wait already running is not cut short (#1574).
