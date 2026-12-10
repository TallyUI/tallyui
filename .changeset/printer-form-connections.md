---
'@tallyui/components': minor
---

`PrinterForm` takes two new optional props.
- `connections` sets which connection kinds the form offers: Network, Print Dialog, Bluetooth or USB. They are always drawn in that order. The default is Network and Print Dialog, as before. When editing a printer, its own connection is always offered.
- `onDiscover` adds a Find Printers button under Address. The form calls it during the press, so a Web Bluetooth or WebUSB chooser can open from it. Choosing a found printer fills in Address, Port (network only), Vendor, and Name if Name is empty.

The new types `PrinterConnection` and `DiscoveredPrinter` are exported.
