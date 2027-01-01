---
"@tallyui/pos": minor
"@tallyui/components": minor
---

A "Return item" key on the cart's quantity keypad turns a line into a returned one and back, as in WCPOS v2. − goes on below -1, and a returned quantity is drawn with a true minus sign.

It is off until the app asks for it: pass `returnLines: true` to `useSale`. The key shows only when the store declares the `returnLines` capability too; the sale's new `returnLines` says whether both hold. Without the option nothing changes, and a quantity below 0 removes the line as before.

- **The return is not tied to the sale the item came from.** The same item can still be refunded on its original order, and the customer would get the money twice.
- `Cart` takes `approveReturn`, asked before a quantity goes below 0 or further below it and before the price of a returned line goes up. Without it every cashier can return an item. A yes is dropped if the line's quantity, price or tax, the customer, the exemption or the step changed while it was asked. While it is given, the tax of a returned custom line cannot be edited.
- A returned line has no Discount action, and a sale that holds one offers no picking by item on the payment screen.
- A refused order that holds a returned item says "This sale holds a returned item, so it can't be reopened here."
- `LinePopover` takes `signed`, and a `KeypadKey` takes `selected`.
