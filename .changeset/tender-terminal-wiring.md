---
'@tallyui/components': minor
'@tallyui/pos': minor
---

`TenderPane` and `Tender` take `drivers` (a `PaymentDriverRegistry`) and `onOpenReaderSettings`. A device-capture method whose provider has a driver gets a tile with a reader status dot; selecting it shows the reader line above the keypad and turns Take into Send, which records one pending leg through the new `sale.collectTerminalLeg` and shows the terminal leg view until the reader settles. The leg counts as paid only once captured, and Complete sale stays the cashier's press. Without `drivers`, the pane is unchanged.
