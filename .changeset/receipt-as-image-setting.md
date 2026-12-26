---
"@tallyui/pos": minor
"@tallyui/components": minor
---

The new Print receipts as an image switch lets shops turn on image printing for individual printers. Pass the `receiptAsImage` prop to `PrinterForm` when the transport has `drawReceipt`. The `printer_profiles` collection moves to schema version 1 and keeps existing profiles unchanged. Open it with `addPrinterProfileCollection(db)`, which now refuses a `multiInstance` database, so create the database with `multiInstance: false`. An app that adds only `{ schema: printerProfileSchema }` now fails with RxDB error `DM4` on a till that already has printers saved, while a new till opens normally. After the upgrade, an older version of the app no longer sees the saved printers. Image printing is not yet proven on a real printer.
