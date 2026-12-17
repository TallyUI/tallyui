---
'@tallyui/pos': minor
---

Register: a host can now drop register commands that the store refused and will not take, so they stop holding back the ones behind them (#2510). The host records the drop at the store first, then calls `dropRegisterCommands` with the store's record ids. Each dropped row stays rejected with the new final code `REGISTER_COMMAND_DROPPED` and keeps its earlier error as evidence. The outbox never resends it, stops blocking on it, and wakes to send what it held back. Commands that are pending, applied, already final, or the open of a session in conflict are refused, each with its reason. `previewRegisterDrop` is read-only: it lists what a drop would affect (an unknown session, expected cash, session state, closure order) and the unsent commands behind each, for the host to show before asking for approval.
