---
'@tallyui/database': patch
---

`resume()` starts the sync at once after a sign-in. A pull that was still on its way with the old sign-in no longer stops the sync again when it fails, and `resume()` ends the retry waits that have begun, so products and customers do not wait up to 5 minutes. Call it after a sign-in or a press on retry, never from an `error$` or `notice$` subscriber: each call asks the store at once. With a connectivity tracker, a change of the link also ends the wait after a passing error. The till repeats a failed pull itself now; `error$` still gets every such error.
