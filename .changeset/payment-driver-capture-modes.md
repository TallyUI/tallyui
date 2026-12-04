---
'@tallyui/pos': minor
'@tallyui/components': patch
---

A payment driver may declare `captureModes` (default `['device']`); the till pairs a method with a driver only when the method's capture mode is one of them, so a server-terminal driver takes `server` methods.
