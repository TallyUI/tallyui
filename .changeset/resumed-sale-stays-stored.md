---
'@tallyui/pos': patch
---

Resuming a sale now turns its stored copy into a live draft in one write when autosave applies. The till retries failed writes while the sale is open, and tries once more when it unmounts with a failed write outstanding. A sale with a payment of its own goes on being stored in the live copy it already has while the session is missing. A till that starts waits for the last till's writes. A sale that is open in one till is no longer parked, discarded or resumed by another till on the page.
