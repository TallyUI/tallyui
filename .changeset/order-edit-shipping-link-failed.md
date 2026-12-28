---
'@tallyui/components': patch
---

`OrderEditForm` with `shippingFollowsBilling` gives shipping the new customer's billing address also when the customer change is sent again after a conflict, and a billing save that failed no longer keeps the link once the old text is back, unless the answer to that save was lost.
