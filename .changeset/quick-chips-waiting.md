---
'@tallyui/components': patch
'@tallyui/pos': patch
---

Beside a waiting payment, the tender pane's quick chips now offer at most what is left to pay, so tapping Exact or Full balance no longer stores change nobody gave. A cash method that gives no change never stores change, and an amount set by the Full balance chip stays an amount to pay after a switch to cash.
