---
'@tallyui/components': patch
---

`CustomerForm` now reads its placeholders (First name, Last name, the email example, Phone number), the free-text Address field's label and placeholder, and its default Save Customer label from the components catalogue, under 7 new `customer_form.*` keys. A `submitLabel` you pass still wins. The English text is unchanged.
