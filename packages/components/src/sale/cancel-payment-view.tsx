/**
 * WCPOS v2's cancel-payment view (use-tender-flow.ts): before anything is voided, each payment taken here is listed as cash to
 * return, a void on its method, or a refund from the order. ADR-072 d3 (amended 2026-11-22): it ends on the cart, not in
 * checkout as v2 does, because park() runs only from the cart and a refund-only leg's sale must still be able to park.
 */
import { useEffect, useState, type ComponentProps, type JSX } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFormatMoney, wireMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { canVoidLeg, cashToReturnMinor, cashVoidRefusal, countsTowardPaid, type Order, type useSale } from '@tallyui/pos';
import { useT } from '../i18n';
import { heldTillLeg } from './held-leg';
import { offeredMethods } from './offered-methods';
import { cancelLine, legTitle, type TenderLedger } from './tender-ledger';
import { refusalOf, voidLeg } from './void-leg';
import { claimVoid, releaseVoid, warnUnpairedBeforeVoid } from './void-in-flight';
import { useTakeInFlight } from './take-in-flight';

type Leg = Order['payments'][number];
/** tender-pane.tsx's button. */
const button = 'min-h-11 justify-center rounded-md border border-border bg-card px-4 py-2';

/** The leg's offered descriptor, as TenderLedger's: its own id and its wire method both match. */
export function legDescriptor(offered: PaymentMethodDescriptor[], leg: Leg): PaymentMethodDescriptor | undefined {
  return offered.find((method) => method.id === (leg.methodId ?? leg.method) && wireMethodOf(method) === leg.method);
}

/** TenderLedger's Cancel payment rule: the offered method can void the leg, and the leg is not held. Any other leg is refund-only. */
export function voidableLeg(order: Order, offered: PaymentMethodDescriptor[], leg: Leg): boolean {
  const descriptor = legDescriptor(offered, leg);
  return !!descriptor && canVoidLeg(leg, descriptor) && !heldTillLeg(order, leg);
}

/** The legs the view lists: taken here, still counting, not held, and not in `heldElsewhere` (useSale's). */
export function cancelLegs(order: Order, heldElsewhere: readonly string[] = []): Leg[] {
  return order.payments.filter((leg) => countsTowardPaid(leg) && leg.takenAt !== undefined && !heldTillLeg(order, leg) && !heldElsewhere.includes(leg.id));
}

/** ADR-094 item 6: the first of `voidable` the core would refuse once every other voidable leg is voided, or undefined. Checked before any beforeVoid, so a refused void is never journalled. */
export function cancelRefusedLeg(order: Order, voidable: Leg[], parts: ReturnType<ReturnType<typeof useSale>['cashRoundingParts']>): Leg | undefined {
  const ids = new Set(voidable.map((leg) => leg.id));
  const after = { ...order, payments: order.payments.map((leg) => (ids.has(leg.id) ? { ...leg, status: 'voided' as const } : leg)) };
  return voidable.find((leg) => cashVoidRefusal(after, leg.id, parts));
}

export function CancelPaymentView({ sale, methods, onClose, onRefused, beforeVoid, afterVoid }: { sale: ReturnType<typeof useSale>; methods?: PaymentMethodDescriptor[]; onClose: () => void;
  /** Closes the view when Cancel and void is refused or fails. */
  onRefused: () => void;
  /** Runs before each leg this view voids, as in TenderLedger. */
  beforeVoid?: ComponentProps<typeof TenderLedger>['beforeVoid'];
  /** Runs after each leg this view voids, as in TenderLedger. */
  afterVoid?: ComponentProps<typeof TenderLedger>['afterVoid'] }): JSX.Element {
  const formatMoney = useFormatMoney();
  const t = useT();
  const [voiding, setVoiding] = useState(false);
  useEffect(() => { warnUnpairedBeforeVoid(beforeVoid, afterVoid); }, [beforeVoid, afterVoid]);
  const { order } = sale;
  const taking = useTakeInFlight(order.id);
  const money = (minor: number) => formatMoney({ amount: minor, currency: order.currency }) ?? '';
  const offered = offeredMethods(methods);
  const legs = cancelLegs(order, sale.heldElsewhere);
  const voidable = legs.filter((leg) => voidableLeg(order, offered, leg));
  const latestFirst = [...voidable].reverse();
  // Void latest first (ADR-094 item 6: a later cash rounding is voided before the one it was computed against). A leg the core would refuse closes the view before any beforeVoid, and the pane shows the sale's error.
  const confirm = async () => {
    if (voiding) return;
    const refused = cancelRefusedLeg(order, voidable, sale.cashRoundingParts());
    if (refused && refusalOf(sale, refused.id)) { voidLeg(sale, refused.id); return onRefused(); }
    setVoiding(true);
    try {
      for (const leg of latestFirst) {
        if (!beforeVoid && !sale.isEarlierCash(leg.id)) {
          if (!voidLeg(sale, leg.id)) return onRefused();
          continue;
        }
        if (refusalOf(sale, leg.id)) { voidLeg(sale, leg.id); return onRefused(); }
        if (!claimVoid(order.id, leg.id)) return onRefused(); // #1271: leave the leg to the ledger
        try {
          if (beforeVoid) {
            let go = false;
            try { go = (await beforeVoid(leg)) !== false; } catch { /* the host reports its own error */ }
            if (!go) return onRefused();
          }
          const answer = voidLeg(sale, leg.id);
          const voided = typeof answer === 'boolean' ? answer : await answer;
          try { if (beforeVoid) afterVoid?.(leg, voided); } catch { /* the host reports its own error */ }
          if (!voided) return onRefused();
        } finally { releaseVoid(order.id, leg.id); }
      }
      sale.cancelTender();
    } finally { setVoiding(false); }
  };
  return <View testID="tender-cancel-view" className="gap-3">
    <Text className="text-lg font-semibold text-foreground">{t('pos_checkout.cancel_payment')}</Text>
    {legs.map((leg) => <View key={leg.id}>
      <Text testID={`tender-cancel-leg-${leg.id}`} className="text-foreground">{cancelLine(t, money, leg, legDescriptor(offered, leg), voidable.includes(leg), cashToReturnMinor(order, leg), legTitle(methods, leg))}</Text>
      {sale.earlierCash && sale.isEarlierCash(leg.id) && sale.voidRefusal(leg.id) !== 'after_close' ? <Text testID={`tender-cancel-leg-${leg.id}-earlier-cash`} className="text-muted-foreground text-sm">{t('pos_checkout.earlier_cash_note')}</Text> : null}
    </View>)}
    <Pressable testID="tender-cancel-keep" accessibilityRole="button" onPress={onClose} disabled={voiding} className={`rounded-md bg-primary px-4 py-3${voiding ? ' opacity-50' : ''}`}>
      <Text className="text-center font-semibold text-primary-foreground">{t('pos_checkout.keep_taking_payment')}</Text>
    </Pressable>
    {voidable.length > 0 ? <Pressable testID="tender-cancel-confirm" accessibilityRole="button" onPress={confirm} disabled={voiding || taking} className={`${button}${voiding || taking ? ' opacity-50' : ''}`}>
      <Text className="text-center text-destructive">{t('pos_checkout.cancel_and_void')}</Text>
    </Pressable> : <Pressable testID="tender-cancel-back" accessibilityRole="button" onPress={sale.cancelTender} className={button}>
      <Text className="text-center text-foreground">{t('common.back')}</Text>
    </Pressable>}
  </View>;
}
