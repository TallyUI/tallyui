---
"@tallyui/connector-woocommerce": patch
"@tallyui/connector-medusa": patch
"@tallyui/connector-vendure": patch
---

The store's time for the clock check at register opening is asked uncached. An answer kept by a browser, a page cache or a CDN carries an old time, and the till would then ask about a clock that is right. The WooCommerce connector also adds a changing `_` value to the address, because a page cache in front of a WordPress site can keep the answer whatever the browser asks for.
