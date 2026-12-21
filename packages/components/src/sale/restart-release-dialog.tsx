import { useState, type JSX } from 'react';
import { View } from 'react-native';
import { useT } from '../i18n';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../ui/dialog';
import { Text } from '../ui/text';

/** The instant a uuidv7 id was minted (its first 48 bits, milliseconds since the epoch), as an ISO string; undefined for any id that is not a uuidv7. Server legs get a uuidv7 id when the till records them (use-sale.ts addTender). */
export function legRecordedAt(id: string): string | undefined {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return undefined;
  const ms = parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
  return new Date(ms).toISOString();
}

export function RestartReleaseDialog({ amount, time, kind = 'no_charge_found', from, onCancel, onRelease }: {
  amount: string; time?: string; kind?: 'no_charge_found' | 'store_cannot_find' | 'server_amount_differs'; from?: string; onCancel: () => void; onRelease: () => void;
}): JSX.Element {
  const t = useT();
  const [ticked, setTicked] = useState(false);
  const over = kind === 'server_amount_differs', missing = kind === 'store_cannot_find';
  const description = over ? (from !== undefined ? t('pos_checkout.restart_amount_changed', { till: from, server: amount }) : t('pos_checkout.restart_amount_changed_to', { server: amount }))
    : t(missing ? 'pos_checkout.restart_not_found_body' : 'pos_checkout.restart_release_body');
  const line = over || missing ? t(over ? 'pos_checkout.restart_amount_over_tick' : 'pos_checkout.restart_not_found_tick', { amount })
    : time !== undefined ? t('pos_checkout.restart_release_tick', { amount, time }) : t('pos_checkout.restart_release_tick_no_time', { amount });
  return <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
    <DialogContent testID="restart-release-dialog">
      <DialogTitle>{t('pos_checkout.release_payment_question')}</DialogTitle>
      <DialogBody testID="restart-release-dialog-body">
        <DialogDescription>{description}</DialogDescription>
        <Text testID="restart-release-dialog-charged">{t(over ? 'pos_checkout.restart_amount_over_note' : 'pos_checkout.restart_release_charged')}</Text>
        <View className="flex-row items-center gap-2">
          <Checkbox testID="restart-release-dialog-tick" accessibilityLabel={line} checked={ticked} onCheckedChange={setTicked} />
          <Text>{line}</Text>
        </View>
      </DialogBody>
      <DialogFooter>
        <Button testID="restart-release-dialog-cancel" variant="outline" className="min-h-11" onPress={onCancel}><Text>{t('common.cancel')}</Text></Button>
        <Button testID="restart-release-dialog-confirm" variant="destructive" className="min-h-11" disabled={!ticked} onPress={() => { if (ticked) onRelease(); }}><Text>{t('pos_checkout.release_payment')}</Text></Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
