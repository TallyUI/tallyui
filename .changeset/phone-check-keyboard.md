---
'@tallyui/components': patch
---

On web, the Add Fee / Add Shipping dialog and the order details sheet keep their wide key rows when an on-screen keyboard opens on a short landscape tablet: their phone check now reads the layout viewport height, as WCPOS v2's useIsPhone does.
