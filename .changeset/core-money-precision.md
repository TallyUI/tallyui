---
'@tallyui/core': minor
---

fiscalFiguresErrors and precheckCommand take the store's money precision and compare the ISO display block with store-unit payload figures exactly; ServerCapabilities gains moneyUnits from /tally/v1/info; new types RegisterClosureNumberInvalidData, RegisterErrorDataMap and CommandErrorDataMap. Without a precision, nothing changes.
