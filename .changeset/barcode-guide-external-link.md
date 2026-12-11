---
'@tallyui/components': patch
---

The barcode settings' three guide links (scanner setup, service UUID, troubleshooting) draw `ExternalLinkIcon` after their text, as WCPOS v2 marks a link that leaves the app. The glyph is hidden from screen readers, so the links' names are unchanged.
