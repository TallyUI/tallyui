---
'@tallyui/pos': patch
---

Resuming a sale now turns its stored copy into a live draft in one write when autosave applies. The till retries failed writes while the sale is open and makes one last attempt when it unmounts.
