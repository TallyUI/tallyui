---
'@tallyui/components': patch
---

The Products screen's inline price and stock cells keep text typed while the store read is in flight and commit it once the read opens, instead of dropping it. A cell nobody typed in still shows the store's fresh value.
