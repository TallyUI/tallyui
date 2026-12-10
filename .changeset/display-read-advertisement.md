---
'@tallyui/core': minor
'@tallyui/pos': minor
---

A paired customer display now reads the store's display advertisement (ADR-085 d7) with its token, so it uses the store's ICE (TURN) servers and snapshot setting instead of only what it was built with.

- `DisplaySignalling` gains an optional `readAdvertisement(dctx, token)`. Its refusals are the same as `readSnapshot`'s. A connector parses the server's `customerDisplay` with `parseDisplayAdvertisement` and throws `DisplaySignallingError('server')` when that gives `undefined`.
- `createMemoryDisplaySignalling` implements it, behind the same token check as `readSnapshot`. A new `advertisement` option sets what it returns; the default is `DEFAULT_ICE_SERVERS` with snapshots on.
- `createDisplayClient` reads it once per paired session, before it starts polling. On a network or server error it keeps `options.advertisement`, which is now the fallback. A refused token forgets the display, as every other paired call does. A signalling without `readAdvertisement` behaves exactly as before.
