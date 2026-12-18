import { useState, type JSX, type ReactNode } from 'react';
import { View } from 'react-native';
import { useT } from '../i18n';
import { draws } from '../lib/draws';
import { Button } from '../ui/button';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { Text as UIText } from '../ui/text';

export interface OrderDetailActionsProps {
  orderNumber: string;
  /** Re-open the order; draws the Re-open button in the pinned actions row. */
  onReopen?: () => void;
  /** Sync the order with the server; draws the Sync button. */
  onSync?: () => void;
  /** Show the order's receipt; draws the Receipt button. */
  onReceipt?: () => void;
  /** Refund the order; draws Refund in the actions row's destructive group. */
  onRefund?: () => void;
  /** Delete the order; draws Delete, which asks for confirmation and calls this only on confirm. */
  onDelete?: () => void;
  /** Close the view; draws Close (outline) first in the actions row's right-hand group, as v2's dialog footer does. Absent: no Close. */
  onClose?: () => void;
  /** Host buttons drawn in the actions row's right-hand group after Receipt and before Re-open, e.g. a platform's Invoice. Passing it alone draws the row. A falsy value (`null`, `undefined`, `false`, `0`, `''`) or `true`: none, and the row is as before. */
  actions?: ReactNode;
  /** Disables Re-open, e.g. while it runs or while storage is degraded. Default `false`. */
  reopenDisabled?: boolean;
  /** Disables Sync, e.g. while it runs, offline, or for an order the server has not got yet. Default `false`. */
  syncDisabled?: boolean;
}

/** v2's pinned order footer: OrderDetail draws it under its scroll; a host that shows OrderDetail in RecordTabs passes it as RecordTabs' `footer` instead, so it stays under every tab. */
export function OrderDetailActions({
  orderNumber, onReopen, onSync, onReceipt, onRefund, onDelete, onClose, actions, reopenDisabled = false, syncDisabled = false,
}: OrderDetailActionsProps): JSX.Element | null {
  const t = useT();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const hostActions = draws(actions);
  if (!(onDelete || onRefund || onSync || onReceipt || onReopen || onClose || hostActions)) return null;
  return (
    <>
      {/* v2's pinned order footer (orders/edit/view.tsx): Delete, Refund and Sync on the left; Close, Receipt and Re-open on the right. */}
      <View testID="order-detail-actions" className="flex-row flex-wrap items-center justify-between gap-2 border-t border-border p-4">
        <View className="min-w-0 shrink flex-row flex-wrap gap-2">
          {onDelete && <Button variant="outline" className="h-11 border-destructive" testID="order-detail-delete" onPress={() => setDeleteOpen(true)}>
            <UIText>{t('order_detail_actions.delete')}</UIText></Button>}
          {onRefund && <Button variant="outline" className="h-11 border-destructive" testID="order-detail-refund" onPress={onRefund}>
            <UIText>{t('order_detail_actions.refund')}</UIText></Button>}
          {onSync && <Button variant="outline" className="h-11" testID="order-detail-sync" onPress={onSync} disabled={syncDisabled}
            accessibilityState={{ disabled: syncDisabled }}><UIText>{t('order_detail_actions.sync')}</UIText></Button>}
        </View>
        <View className="ml-auto flex-row flex-wrap gap-2">
          {onClose && <Button variant="outline" className="h-11" testID="order-detail-close" onPress={onClose}><UIText>{t('common.close')}</UIText></Button>}
          {onReceipt && <Button variant="outline" className="h-11" testID="order-detail-receipt" onPress={onReceipt}><UIText>{t('common.receipt')}</UIText></Button>}
          {hostActions ? actions : null}
          {onReopen && <Button className="h-11" testID="order-detail-reopen" onPress={onReopen} disabled={reopenDisabled}
            accessibilityState={{ disabled: reopenDisabled }}><UIText>{t('order_detail_actions.reopen')}</UIText></Button>}
        </View>
      </View>
      {onDelete && <ConfirmDialog
        testID="order-detail-delete-dialog"
        title={t('order_detail_actions.delete_title', { number: orderNumber })}
        description={t('order_detail_actions.delete_description')}
        confirmLabel={t('order_detail_actions.delete')}
        open={deleteOpen} onOpenChange={setDeleteOpen}
        onConfirm={onDelete}
      />}
    </>
  );
}
