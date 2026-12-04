---
'@tallyui/pos': minor
---

The order outbox's `state.rejected` (and so outbox health's `attention`) leaves out a refusal a cashier marked handled, by the same rule as `needsAttention` (`attentionHandled`). `useOrderOutbox()` gains `markAttentionHandled(orderId)`, which refreshes the count before it resolves.
