---
'@tallyui/pos': patch
---

An outbox flush or restart now takes effect even while the previous send is finishing. A stopped outbox no longer raises the sign-in prompt. The prompt clears when the store records the last waiting sale.
