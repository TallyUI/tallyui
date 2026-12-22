---
'@tallyui/pos': patch
'@tallyui/components': patch
---

When you edit two fields on the same product in quick succession, the till now sends the second change after the first save finishes, even if your sign-in renews during the save, and drops it if your editing session changes. If the first save is unconfirmed, the till stops without sending the second change. If the store refuses both changes, each field shows its own notice.
