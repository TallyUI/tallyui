---
'@tallyui/components': patch
---

The barcode scanning settings' Sound section (`BarcodeSoundSection`, shown through `BarcodeScanningSettings`'s `sound` prop) now reads its words from the components catalogue through the new `barcode_sound.*` keys. This covers:
- the Sound heading and the "Play a sound on scan" switch;
- the theme list, with the Classic, Checkout and Soft names and descriptions;
- the preview buttons;
- the volume label;
- the success, failure and vibration switches.

Under a host's `I18nProvider` these follow the cashier's language, both as visible text and as accessible names. The English text is unchanged.
