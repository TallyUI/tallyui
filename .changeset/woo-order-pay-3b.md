---
'@tallyui/pos': minor
---

The order-pay leg now takes `sessionsOn` (useRegisterSession's `enabled`) in place of a caller-built drawer set: it gates the page and tags the drawer from the store reading's `drawerMethodIds`, needs an open register only when sessions are on and that set is non-empty, and tags no drawer on a host without sessions. A store read that hangs 15 s counts as offline, and a not-paid attempt the store later shows paid or in motion settles under that attempt.
