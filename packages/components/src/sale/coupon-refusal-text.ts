import type { CouponRefusal } from '@tallyui/pos';
import type { useT } from '../i18n';
import { saleErrorText } from './sale-error-text';

/**
 * A coupon refusal as the cashier reads it (ADR-102, after v2's coupon-rejection-message.ts): a known `code` shows its
 * catalogue key (v2's key names); any other code, no code, or a plain string shows as saleErrorText gives it.
 * `formatAmount` turns a spend limit's bare decimal into the text to show, in the sale's currency.
 * Every key is a literal so the catalogue test finds it.
 */
export function couponRefusalText(t: ReturnType<typeof useT>, refusal: string | CouponRefusal,
  formatAmount: (amount: string | number) => string): string {
  if (typeof refusal === 'string') return saleErrorText(t, refusal);
  const params = refusal.params ?? {};
  switch (refusal.code) {
    case 'not_found': return t('pos_cart.coupon_not_found');
    case 'already_applied': return t('pos_cart.coupon_rejected_already_applied');
    case 'expired': return t('pos_cart.coupon_rejected_expired');
    case 'usage_limit_reached': return t('pos_cart.coupon_rejected_usage_limit');
    case 'usage_limit_reached_for_customer': return t('pos_cart.coupon_rejected_usage_limit_customer');
    case 'minimum_spend_not_met': return t('pos_cart.coupon_rejected_minimum_spend', { amount: formatAmount(params.amount ?? '') });
    case 'maximum_spend_exceeded': return t('pos_cart.coupon_rejected_maximum_spend', { amount: formatAmount(params.amount ?? '') });
    // For individual_use `params.code` is the coupon being added; for the conflict, the one already applied.
    case 'individual_use': return t('pos_cart.coupon_rejected_individual_use', { code: String(params.code ?? '') });
    case 'individual_use_conflict': return t('pos_cart.coupon_rejected_individual_use_conflict', { code: String(params.code ?? '') });
    case 'email_required': return t('pos_cart.coupon_rejected_email_required');
    case 'email_not_allowed': return t('pos_cart.coupon_rejected_email_not_allowed');
    case 'not_applicable_to_cart': return t('pos_cart.coupon_rejected_not_applicable');
    default: return saleErrorText(t, refusal.refusal);
  }
}
