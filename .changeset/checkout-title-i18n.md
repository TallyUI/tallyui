---
'@tallyui/components': patch
---

CheckoutTitle: the fallback customer word "Guest" and the same-day word "Today" now come from the components catalogue (`common.guest` reused; 1 new key, `pos_checkout.today`), so a locale can translate them. A customer's name is shown as given, and the day and time still follow the `locale` prop. The English is unchanged.
