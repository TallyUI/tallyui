---
'@tallyui/components': minor
---

`CustomerDisplayPairing` now reads its text through the catalogue (i18n slice 5g): the title, the Code and Display name labels, Pair and its hint, the five pairing errors, Check code with its hint, Cancel, and the Offline notice. Code and Offline use WCPOS v2's keys. The English text is unchanged.

`defaultName` now defaults to the catalogue's `customer_display.default_name`, translated when the code form appears ("Customer display" in English, as before). A name the app passes still wins, and Pair sends the name as shown, so a stored display name is in the language it was paired in (ADR-102 point 8).
