---
'@tallyui/pos': minor
'@tallyui/components': minor
---

A closing report can wait for its sales. Give `closureWaitsForSales: { orders, backendNotFound }` to `createRegisterOutbox` or `useRegisterOutbox` when the store works out the closing report from the orders it holds, as WCPOS does: a report that arrives before its sales is short there. The report then waits until the session's pending sales are answered, for 30 minutes at most. Time without a connection or while the store asks for a sign-in is counted apart, for 24 hours at most; from a day after the close, 30 minutes with the app open in one go are enough, also after a restart. The register's next opening stays behind the report, and the cashier can go on selling. Pass the same `createBackendNotFound()` tracker to the order outbox and the register outbox. `OutboxState.closureWaitsForSales` counts the sales waited for, and `SyncStatus` shows it. Without the option the closing report goes as before.

`BackendNotFound` has three new methods, `networkFailedAt()`, `signInNeeded()` and `recordReach()`; a tracker you wrote yourself needs all three. `requeue()` on the register outbox now returns its count when reading the state fails after the till updates were put back.
