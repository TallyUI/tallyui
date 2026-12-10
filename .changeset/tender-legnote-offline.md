---
'@tallyui/components': minor
---

`TenderPane` and `Tender` take `legNote`, passed to the payments ledger, the same as Cart's `tenderLedger.legNote`. While `offline`, the pane now shows "Offline" beside Split. A new `settlesLater(method)` prop picks each method tile's offline line: `true` gives WCPOS v2's "Sent when back online" and "Store may refuse", `false` gives "Needs a connection". Without `settlesLater`, every tile keeps today's "Offline" line. All of it is advisory: no tile or Take is disabled.
