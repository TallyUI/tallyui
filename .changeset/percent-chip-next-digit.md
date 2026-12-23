---
'@tallyui/components': patch
'@tallyui/pos': patch
---

In percent entry, the first digit after a 10, 20, 25 or 50 % chip now starts a new number, so 25 % then 1, 5 is 15 %. Before, the digit was added to the chip's number: most were ignored, and 0 after 10 % gave 100 %.
