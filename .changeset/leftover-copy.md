---
"@tallyui/pos": minor
"@tallyui/components": minor
---

A leftover copy of a finished sale is found after an app restart too, and no draft is deleted while it holds a payment that no stored order has.

- With `orders`, `resume` and `complete()` look for the finished order on every resumed sale, not only on a reopened one. An order opened from the store's own list is not looked up.
- Pass `orders: null` while the collection is still loading (`useOrderOutbox().orders` is null until it is ready). The till then says that it couldn't check, leaves the sale parked or unfinished, and removes nothing. `undefined` still means that the app has no orders, and behaves as before.
- `resume` now resolves with `PARKED_SALE_UNCHECKED` when the stored orders can't be read. For a reopened sale it used to reject.
- Trying again after a failed save asks for the finished order every time, for the same sales. It delivers the pending order when no other order finished the sale, or when the pending order itself is already stored.
- When the register finds that a finished order holds a payment, the parked sale remembers it after a restart. An older app ignores this.
- At start-up a draft of a stored order is removed only when the order holds every payment on it. A payment that only has the same method and amount as one of the order's keeps the draft, and opening it says to give that payment back. The exception is a payment saved by 6.56.0 or older under an id of the old form: that draft becomes a parked sale, and opening it still clears it as finished, as before.
- Discarding a parked sale that was resumed or removed in the meantime now always says so. `discardWithApproval` used to return without an error when there was no question about cash.
- New exported sentences: `PARKED_SALE_UNCHECKED` and `SALE_UNCHECKED`.
