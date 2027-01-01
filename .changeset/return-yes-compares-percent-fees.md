---
"@tallyui/components": patch
---

`Cart`'s `approveReturn`: a yes writes nothing if a percentage fee was added, changed or removed while the manager was asked. A percentage fee follows the lines, so with a 10% fee added meanwhile, a returned item of 10.00 took another 1.00 off the sale that the manager had not been asked about. On a tax-exempt sale it also writes nothing if the tax behind the exemption changed, of the line or of a percentage fee: an amount that includes its tax is less that tax there.
