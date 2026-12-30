---
'@tallyui/pos': patch
---

A sale the store refused twice, and that was completed on another register in between, was counted twice in the first session's closing report and register panel. It is now counted once. A refused sale also keeps its cash in the report of the session that took it when its later order, completed on another register, is only passed to that session for a card check. Before, that cash was in no report.
