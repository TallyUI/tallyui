---
'@tallyui/pos': patch
---

When a read of payment outcomes fails and the only open card payments are on sales over 7 days old, the till asks again 15 minutes later instead of waiting for a restart or a reconnect.
