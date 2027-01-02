---
"@tallyui/components": patch
---

`CashTendered` reads a typed comma as the decimal sign when the money format names no separator: "100,50" is 100.50. Before, the comma key did nothing and the amount became 10050. Text with a comma that gives no amount, such as "1,000", shows "Enter a valid amount." and `onChangeAmount` gets 0 until it is corrected. Nothing changes when a separator is named.
