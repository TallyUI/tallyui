# @tallyui/pos

Shared POS business logic for Tally UI — tax, orders, payments, discounts, receipts. Docs: [tallyui.com/docs/pos](https://tallyui.com/docs/pos).

## Adopting useOrderEdit in a platform app

Every platform app adopts the order Edit tab the same way:

1. Bump `@tallyui/pos` and `@tallyui/components` to the release that ships `useOrderEdit` (with `status.unavailable` on `OrderEditForm`).
2. Check that the platform's connector implements both `orderEdit` and `getOrders`. Without both, `edit.kind` is `none` and no Edit tab shows.
3. Call `useOrderEdit({ connector, context, orderId, order, lock })` in the order-detail screen. Fill `lock` from the app's own online state, storage state, `heldHere` (resolved from `useSale().holdsStoreOrder(orderId, { ignoreReceipt: true })`, which is async) and reopen rows.
4. Render the View tab from the hook's `order`, not from the app's own copy, so the re-read totals show. Show the Edit tab only when `edit.kind !== 'none'`, spreading `edit.form` into `OrderEditForm` and adding the app's customer `renderPicker`.
5. When `orderRead` is `'failed'`, show the app's own notice with a retry that calls `refresh()`.
6. Add a test in the app: after a saved address or customer change, the View shows the store's new total without a manual refresh. Name it for the front desk condition of 3 Dec 2026.

The full contract is on [tallyui.com/docs/pos#order-editing](https://tallyui.com/docs/pos#order-editing).
