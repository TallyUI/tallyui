// WCPOS v2's Add Fee sheet (add-fee.tsx).
import { useState } from 'react';
import { ScrollView } from 'react-native';
import { Stack } from 'expo-router';
import {
  Button, ChargeForm, Dialog, DialogContent, DialogHeader, DialogTitle, Text, type ChargeFormProps,
} from '@tallyui/components';

const euros = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });

export default function AddFeeScreen() {
  const [open, setOpen] = useState(false);
  const [applied, setApplied] = useState<string | null>(null);
  const apply: ChargeFormProps['onApply'] = (charge) => {
    setApplied(`Fee ${charge.name} ${charge.percent !== undefined ? `${charge.percent}%` : euros.format(charge.amountMinor / 100)}`);
    return null;
  };
  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="p-4 gap-4 items-start" testID="add-fee-screen">
      <Stack.Screen options={{ title: 'Add Fee' }} />
      <Button testID="open-add-fee" onPress={() => setOpen(true)}><Text>Add Fee</Text></Button>
      <Text testID="add-fee-applied" className="text-foreground">{applied ?? 'No fee added'}</Text>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent testID="add-fee-dialog" side="left" showClose className="bg-card">
          <DialogHeader><DialogTitle>Add Fee</DialogTitle></DialogHeader>
          <ChargeForm layout="dialog" kind="fee" currency="EUR" allowPercent pricesIncludeTax
            lineTax={{ none: false, classes: true }}
            taxClasses={[{ id: 'reduced-rate', label: 'Reduced rate' }, { id: 'zero-rate', label: 'Zero rate' }]}
            onApply={apply} onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </ScrollView>
  );
}
