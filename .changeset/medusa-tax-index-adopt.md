---
'@tallyui/core': minor
'@tallyui/pos': patch
'@tallyui/connector-medusa': patch
---

Fixes a Medusa tax bug in 6.29.0 (#2380): when two store-settings reads overlapped, a read the till dropped could still rebuild the connector's tax-override index, so a product with a tax override could be taxed at the wrong rate. Reads overlap whenever `useStoreSettings`' context changes mid-read. That happens on a cold start from cached settings, when capabilities arrive after mount, and on a region change, retry or reconnect.

- `TallyConnector` gains an optional `adoptStoreSettings(settings)`. `useStoreSettings` calls it with each result it accepts, before `ready`, and never with one it drops.
- Once a Medusa connector has been given settings by `adoptStoreSettings` or `hydrateMedusaTaxOverrides`, only those two calls rebuild its index; its own `storeSettings` reads no longer do. A host that restores cached settings with `hydrateMedusaTaxOverrides` and sells while `useStoreSettings` loads therefore keeps the cached rates until the new settings are accepted.
- A host that calls `storeSettings` directly and never adopts or hydrates keeps the 6.29.0 behaviour: the latest read builds the index.
