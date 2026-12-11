---
'@tallyui/components': patch
---

TenderPane's method tiles drop to three a row when the measured tile grid is too narrow for five tiles of at least 96 px, as in the checkout column of a 768 px tablet. The window rule (three on a phone) still applies and decides the first render. #2180.
