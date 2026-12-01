---
'@tallyui/database': minor
---

The connectivity tracker gains a `link-up` event and `linkUp()`, the OS saying the link is back, as WCPOS v2's online status flips on the OS event. An offline verdict ends at once, whether it came from `linkDown()` or from 30 s of failures, and the failure window restarts; while online or degraded, link-up changes nothing. The update-required latch is left alone. A replication fed by the tracker queues one more pass when the verdict goes from offline to online, unless it is paused, held for sign-in or latched; the pass runs after any pass already in progress, including a retry wait after failures.
