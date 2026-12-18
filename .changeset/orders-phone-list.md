---
"@tallyui/components": patch
---

OrderTable draws WCPOS v2's two-line order rows when the table is under 768 px wide and the host passes `listRow`; the new `useStoreOrderListRow` hook gives `StoreOrder` hosts v2's row content (number and customer, then status, day and payment, with the total on the right).
