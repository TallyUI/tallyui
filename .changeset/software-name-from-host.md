---
'@tallyui/pos': minor
---

Documents no longer claim to be WCPOS. Receipts, reprints, wcpos-template receipts, closure documents and report documents carry `software.name` 'TallyUI' unless the host names its software. Pass `ReceiptConfig.software.name`, `WcposReceiptOptions.softwareName` or `createClosureContext({ softwareName })`; a WooCommerce host passes 'WCPOS'.
