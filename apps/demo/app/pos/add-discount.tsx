// WCPOS v2's Add Discount sheet (add-coupon.tsx), Quick discount and Coupon tabs, over a stub coupon check.
import { useState } from 'react';
import { ScrollView } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import {
  Button, Dialog, DialogContent, DialogHeader, DialogTitle, DiscountForm, Text, type DiscountCoupon,
} from '@tallyui/components';
import type { Discount } from '@tallyui/pos';

const COUPONS: DiscountCoupon[] = [
  { code: 'SUMMER10', detail: 'Percentage discount', amountLabel: '10%' },
  { code: 'WELCOME5', detail: 'Fixed cart discount', amountLabel: '€5.00' },
];
const euros = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });

/** Accepts a listed code (DiscountForm already sends a case-insensitive typed match as the listed spelling). */
async function applyCoupon(code: string): Promise<string | null> {
  if (COUPONS.some((coupon) => coupon.code === code)) return null;
  // A stand-in refusal; a real app shows its store's own message.
  return `Coupon "${code}" does not exist!`;
}

export default function AddDiscountScreen() {
  const { newCouponOff } = useLocalSearchParams<{ newCouponOff?: string }>();
  const [open, setOpen] = useState(false);
  const [applied, setApplied] = useState<string | null>(null);
  const quick = (discount: Discount) => {
    // value: a percent, or integer minor units for a fixed amount.
    setApplied(`Quick discount ${discount.type === 'percentage' ? `${discount.value}%` : euros.format(discount.value / 100)}`);
    return null;
  };
  const coupon = async (code: string) => {
    const refused = await applyCoupon(code);
    if (refused === null) setApplied(`Coupon ${code}`);
    return refused;
  };
  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="p-4 gap-4 items-start" testID="add-discount-screen">
      <Stack.Screen options={{ title: 'Add Discount' }} />
      <Button testID="open-add-discount" onPress={() => setOpen(true)}><Text>Add Discount</Text></Button>
      <Text testID="add-discount-applied" className="text-foreground">{applied ?? 'No discount applied'}</Text>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent testID="add-discount-dialog" side="left" showClose className="bg-card">
          <DialogHeader><DialogTitle>Add Discount</DialogTitle></DialogHeader>
          <DiscountForm layout="dialog" currency="EUR" onApply={quick} onClose={() => setOpen(false)}
            newCouponDisabledReason={newCouponOff === '1' ? 'New coupons are created when the store is reachable.' : undefined}
            coupons={COUPONS} onApplyCoupon={coupon} onNewCoupon={() => setApplied('New coupon (demo)')} />
        </DialogContent>
      </Dialog>
    </ScrollView>
  );
}
