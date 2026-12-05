---
'@tallyui/core': minor
'@tallyui/connector-vendure': patch
---

`ConnectorAuth.signIn` takes the till's other stored credentials as `init.credentials`. Vendure's sign-in now reads the store's capabilities with them, so a multi-channel server answers for the till's channel (pass `{ credentials: { channel_token } }`). Without them, sign-in behaves as before.
