---
'@tallyui/components': minor
---

`PrinterForm`: Find Printers now has a Stop button, and on a network search it can show how many addresses were checked. `onDiscover` gets a second argument, which is new and optional to use. Call its `onProgress` to show progress, and pass its `signal` on to your search so that Stop ends the work. `Progress` now announces its value and scales its bar by `max`.
