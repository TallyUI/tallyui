---
'@tallyui/components': patch
---

`CustomerDisplaySettings` now reads its copy from the components catalogue through `useT`: 24 new `customer_display_settings.*` keys, plus the reused `common.cancel`, `common.status_offline`, `customer_display.check_code`, `customer_display.pair_error_network` and `customer_display.pair_error_server`. Under a host's `I18nProvider` the pairing flow, status lines, display states, the forget dialog and every pairing error follow the cashier's language. English is unchanged.
