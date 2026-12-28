---
'@tallyui/components': minor
---

`OrderEditForm` takes `shippingFollowsBilling`: the shipping address reads "Same as billing" while it is empty or a copy, and saving billing then writes the copy to shipping too, as WCPOS v2 does. Off by default.
