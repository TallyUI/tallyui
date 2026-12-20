---
'@tallyui/components': minor
'@tallyui/pos': minor
---

On the receipt, a Cart with `checkoutTitle` and `tenderLedger` stays stilled as at checkout, as WCPOS v2's StilledCart: the checkout title, read-only lines and totals, and the paid ledger (Total, Paid, Paid in full) in place of the foot, with no Cancel payment or other leg action and no Order details. `OpenSale` gains an optional `atReceipt` flag; OpenSaleTabs and OpenSalesList read it as v2's "Paid · receipt", on a success chip when the tab is not current. A host that passes none of these props sees no change.
