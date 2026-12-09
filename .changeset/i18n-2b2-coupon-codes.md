---
'@tallyui/pos': minor
'@tallyui/components': minor
---

Coupon refusals now carry a code: `sale.applyCouponDetailed(code)` resolves to `{ refusal, code?, params? }` (the same English `applyCoupon` gives), and DiscountForm's `onApplyCoupon` may resolve that object, so the Coupon tab shows a coded refusal in the locale's words (ADR-102). The English Coupon-tab wording for coded refusals now follows WCPOS v2's.
