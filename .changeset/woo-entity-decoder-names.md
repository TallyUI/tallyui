---
'@tallyui/connector-woocommerce': patch
---

Term names and coupon messages now decode Latin-1 and typographic named entities (é, ’, …, €) and map numeric references 128 to 159 through Windows-1252, as browsers do.
