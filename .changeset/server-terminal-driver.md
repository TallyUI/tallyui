---
'@tallyui/core': minor
'@tallyui/pos': minor
---

`ServerTerminalClient` (core) describes a store server's card-terminal endpoints, and `createServerTerminalDriver({ provider, client })` (pos) turns one into a payment driver that takes `server` capture methods, retries with the leg's known payment intent, and acts on each refusal code (#1741).
