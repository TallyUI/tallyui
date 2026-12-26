---
'@tallyui/database': patch
---

`resume()` starts the sync at once after a sign-in. A pull that was still on its way with the old sign-in no longer stops the sync again when it fails, and `resume()` ends every retry wait, so products and customers do not wait up to 5 minutes. A link that comes back also ends the wait after a passing error. The till repeats a failed pull itself now; `error$` still gets every such error.
