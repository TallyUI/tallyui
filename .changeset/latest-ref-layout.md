---
'@tallyui/components': patch
---

A shortcut pressed in the moment after the screen changes now runs the current action. Until now it could run the action of the screen before, or still answer to a shortcut that had just been rebound or switched off. The same goes for a product search that reports to `onQueryChange` and for a card reader found just after the app passed `ReaderConnection` a new `handoff` or `onTransport`.
