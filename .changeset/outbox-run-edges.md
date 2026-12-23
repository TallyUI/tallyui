---
'@tallyui/pos': patch
---

A sale or register command requeued while the outbox is sending now goes out without another flush. Stopping and starting an outbox while it is sending no longer leaves a command waiting. A flush made while another one is starting joins it, so nothing is sent twice.
