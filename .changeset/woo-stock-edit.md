---
"@tallyui/connector-woocommerce": minor
---

`productEdit` can now change a product's or variation's stock count and turn stock management on or off. Counts need WCPOS 2.0.8 or later, where a sale made during the edit is kept; the stock management switch needs 2.0.4. A variation that uses its parent's stock shows no count of its own. If stock management is off for the whole store, turning it on for a product is refused with a message. Variable products offer stock but no price.
