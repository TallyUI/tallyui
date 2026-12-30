---
"@tallyui/pos": patch
---

A sale that holds a payment no longer loses its stored copy when `resume()` opens it while there is no register session, for example after register sessions were switched off. Before, resuming such a live draft removed it, and the next reload lost the sale with its payment. The copy now stays under the session and register it was saved with, and every later change reaches it. With a session open nothing changes. Apps need no change.
