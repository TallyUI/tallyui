---
'@tallyui/components': patch
---

A row of the product, customer or order table now does nothing on an Enter that your app prevented. Before, an app with its own barcode scanner listener that called `preventDefault()` on the scanner's Enter still selected the product row that was clicked last, so the cart held that product twice. The listener must run in the capture phase.
