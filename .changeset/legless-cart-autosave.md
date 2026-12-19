---
'@tallyui/pos': minor
---

As in v2, a cart with no payment now survives a reload when you pass `drafts`, `orders` and a session. A cart left when its session closes comes back as an Unfinished parked sale. Set `autosave: false` to turn this off.
