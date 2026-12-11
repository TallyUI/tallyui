---
'@tallyui/components': patch
---

The Cart now shows one row's strip at a time, as WCPOS v2 does. Opening the Edit and Remove strip on a product, fee or shipping row closes any other row's strip that is open. On the web, the strip's Total, the camera scan button and the product edit sheet's Hidden fields toggle now carry `aria-expanded`. Before, they set only the native accessibility state, which the browser never saw.
