---
'@tallyui/components': minor
---

`CartFoot` takes `more`, v2's ⋮ target. With no `actions`, the ⋮ calls it in one press, with no menu: the ⋮ is then named by `more.label` and has `aria-haspopup="dialog"`. With `actions`, `more` is the first menu item. `Cart` with `noteSheet` passes "Order details" as `more`, so a cart with no checkout actions opens Order details from the ⋮ in one press, as WCPOS v2 does. With actions, Order details is still listed first in the menu.

A host that passes `noteSheet` and no `checkout.actions` no longer gets a "More actions" button, a `menu` or a `menuitem`: the ⋮ is now a button named "Order details". Tests that open the menu and click its Order details item should click the ⋮ (`cart-foot-more`) instead.
