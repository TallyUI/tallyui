---
'@tallyui/connector-woocommerce': patch
---

Order view: a pending POS order no longer offers On hold while its payments show money, a payment is in progress or awaiting, or the payments cannot be read, because stock WCPOS may complete the sale on that move (#1714). A completed pending sale with no status move left shows its status as read-only with the reason.
