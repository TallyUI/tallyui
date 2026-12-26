---
'@tallyui/pos': minor
---

`useProductEdit` takes an optional `onSettled(target, outcome)`. It is called once for each product change that was sent and ended as saved, already there, changed in the store or unconfirmed, so an app can pull the product again and show the store's new value. Without it nothing changes.
