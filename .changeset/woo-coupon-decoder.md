---
'@tallyui/connector-woocommerce': patch
---

WooCommerce coupon refusal messages now go through the same HTML entity decoder as category and tag names. A refusal that carries `&#0;` or a surrogate reference such as `&#xD800;` keeps it as written, instead of putting a NUL or a broken character in the message the cashier sees. A non-breaking space (`&nbsp;`, as in a price with a spaced currency symbol) now reads as a plain space instead of the literal `&nbsp;`.
