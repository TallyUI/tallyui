---
'@tallyui/connector-woocommerce': patch
'@tallyui/pos': patch
---

The Edit tab of a stored order tells the cashier the truth when the store does not answer. A failed WooCommerce `/site` read now fails the order edit read, where it used to show every field as read-only with "Needs WooCommerce POS 2.0.4 or later". After a save the store refused because the order is gone, `useOrderEdit` gives `not_found` instead of leaving a form open that can never be saved. When a save fails and the read after it fails too, the form stays open with what the cashier typed. No host change is needed.
