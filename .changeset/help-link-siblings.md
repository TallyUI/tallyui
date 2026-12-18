---
'@tallyui/components': patch
---

BarcodeScanningSettings' "Troubleshooting guide", TaxCalculationSettings' "Set in WooCommerce" links and RegisterPicker's "Register guide" draw at their text height under a fine pointer, as WCPOS v2's docs links, and RegisterPicker's "Try again" takes Button sm's 36 px, so the unreachable gate's row is v2's height. Under a coarse pointer each keeps its 44 px touch target. The tax links gain the testIDs `settings-tax-locked-<id>-link`.
