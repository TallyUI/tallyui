import type { JSX } from 'react';
import { useWindowDimensions } from 'react-native';
import { useT } from '../i18n';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '../ui/dialog';
import { IconButton } from '../ui/icon-button';
import { XIcon } from '../ui/icon/x-icon';
import { RefundForm, type RefundFormProps } from './refund-form';

export interface RefundModalProps extends Omit<RefundFormProps, 'onCancel' | 'layout'> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Ports WCPOS v2 modal.tsx: a bounded panel around the refund form. */
export function RefundModal({ open, onOpenChange, ...formProps }: RefundModalProps): JSX.Element {
  const t = useT();
  const { height: windowHeight } = useWindowDimensions();
  const maxHeight = Math.max(320, windowHeight - 64);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent testID="refund-modal" className="max-w-2xl flex-col overflow-hidden" style={{ maxHeight }}>
        <DialogTitle className="pr-6">{t('refund_modal.title', { reference: formProps.orderReference })}</DialogTitle>
        <DialogClose asChild>
          <IconButton variant="ghost" size="sm" className="absolute right-1 top-3 h-11 w-11" testID="refund-modal-dismiss" accessibilityLabel={t('refund_modal.close_panel')}>
            <XIcon size={18} />
          </IconButton>
        </DialogClose>
        <RefundForm {...formProps} layout="dialog" onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
