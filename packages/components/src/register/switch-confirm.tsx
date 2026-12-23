import type { ReactNode } from 'react';
import { View } from 'react-native';
import type { SwitchKind, SwitchWarnings } from '@tallyui/pos';

import { useT } from '../i18n';
import { draws } from '../lib/draws';
import { Button } from '../ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Text } from '../ui/text';

const WARNING_KEYS = {
  unsentSales: 'switch_confirm.unsent_sales',
  unsentTillUpdates: 'switch_confirm.unsent_till_updates',
  parkedSales: 'switch_confirm.parked_sales',
} as const;

export interface SwitchConfirmProps {
  kind: SwitchKind;
  warnings: SwitchWarnings;
  /** The cashier or register switched to; unused for `signOut`. */
  targetName?: string;
  /** The bound register's name, for the descriptions and the sign-out title. */
  registerName?: string;
  /** The host's translated sentence about the outgoing cashier, before the drawer sentence. */
  handoverDescription?: string;
  /** A formatted expected cash amount for the sign-out title; omit while blind. */
  amount?: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** Sign-out with an open session: renders "Close register", which calls this. */
  onCloseRegister?: () => void;
  /** Cashier switch: renders "Print hand-over slip", which calls this. */
  onPrintHandover?: () => void;
  /** Why the cashier's hand-over slip did not print. Clear before the next print. */
  handoverPrintError?: string;
  /** What the switch leaves behind, shown above the warnings for every kind. */
  summary?: ReactNode;
  /** `'stack'` (default): full-width buttons. `'footer'`: WCPOS v2's `AlertDialogFooter`, a column on a phone
   * (primary, alternative, Cancel) and from `sm` up a row aligned to the end (Cancel, alternative, primary).
   * The footer layout caps the dialog at 420 px wide with 16 px padding and 44 px high buttons. */
  layout?: 'stack' | 'footer';
}

/**
 * Confirms a cashier switch, a register switch or a sign-out, naming what it leaves behind (v2 parity A12). Port
 * provenance: WCPOS v2 monorepo `main` 51e7c4351 `packages/core/src/screens/main/pos/cart/switch-confirm.tsx`, with
 * its English copy (`locales/en/core.json`, `register.*`). Not ported: the store switch and its drawer carry, and
 * v2's "The POS reloads as …" lines (a TallyUI app's switch is its platform's own). New here: unsent sales add
 * "anyway" to the confirm, and till updates, parked sales and a partly paid sale are listed too.
 */
export function SwitchConfirm({
  kind, warnings, targetName = '', registerName, handoverDescription, amount, onConfirm, onCancel, onCloseRegister, onPrintHandover,
  handoverPrintError, summary, layout = 'stack',
}: SwitchConfirmProps) {
  const t = useT();
  const anyway = warnings.unsentSales > 0;
  let title: string;
  let description = '';
  let confirm: string;
  if (kind === 'cashier') {
    title = t('switch_confirm.handover_title', { name: targetName });
    description = [
      handoverDescription,
      registerName && t('switch_confirm.handover_description', { register: registerName }),
    ].filter(Boolean).join(' ');
    confirm = t(anyway ? 'switch_confirm.handover_confirm_anyway' : 'switch_confirm.handover_confirm', { name: targetName });
  } else if (kind === 'register') {
    title = t('switch_confirm.switch_title', { name: targetName });
    description = warnings.sessionOpen && registerName
      ? t('switch_confirm.switch_description_open', { name: targetName, register: registerName })
      : t('switch_confirm.switch_description', { name: targetName });
    confirm = t(anyway ? 'switch_confirm.switch_confirm_anyway' : 'switch_confirm.switch_confirm', { name: targetName });
  } else if (warnings.sessionOpen) {
    title = registerName != null
      ? (amount ? t('switch_confirm.open_title_amount', { register: registerName, amount }) : t('switch_confirm.open_title', { register: registerName }))
      : (amount ? t('switch_confirm.open_title_unnamed_amount', { amount }) : t('switch_confirm.open_title_unnamed'));
    description = t('switch_confirm.open_description');
    confirm = t('switch_confirm.sign_out_anyway');
  } else {
    title = t('switch_confirm.sign_out_title');
    confirm = t(anyway ? 'switch_confirm.sign_out_anyway' : 'switch_confirm.sign_out');
  }
  const lines = warnings.warnings.flatMap((w) =>
    w.code === 'openSession' ? [] : [{ code: w.code, text: w.code === 'partlyPaidSale'
      ? t('switch_confirm.partly_paid') : t(WARNING_KEYS[w.code], { count: 'count' in w ? w.count : 0 }) }],
  );
  const hasSummary = draws(summary);
  const printError = kind === 'cashier' && !!handoverPrintError && (
    <Text testID="switch-confirm-handover-error" role="alert" className="text-destructive">
      {handoverPrintError}
    </Text>
  );
  const closeFirst = kind === 'signOut' && warnings.sessionOpen && !!onCloseRegister;
  const buttonClass = layout === 'footer' ? 'h-11' : 'min-h-14';
  const confirmButton = (
    <Button testID="switch-confirm-confirm" variant={closeFirst ? 'outline' : 'default'} className={buttonClass} onPress={onConfirm}>
      <Text>{confirm}</Text>
    </Button>
  );
  const closeButton = closeFirst && (
    <Button testID="switch-confirm-close-register" className={buttonClass} onPress={onCloseRegister}>
      <Text>{t('common.close_register')}</Text>
    </Button>
  );
  const handoverButton = kind === 'cashier' && !!onPrintHandover && (
    <Button testID="switch-confirm-handover" variant="outline" className={buttonClass} onPress={onPrintHandover}>
      <Text>{t('switch_confirm.print_handover')}</Text>
    </Button>
  );
  const cancelButton = (
    <Button testID="switch-confirm-cancel" variant={layout === 'footer' ? 'outline' : 'ghost'} className={buttonClass} onPress={onCancel}>
      <Text>{t('common.cancel')}</Text>
    </Button>
  );
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent testID="switch-confirm" className={layout === 'footer' ? 'max-w-[420px] p-4' : undefined}>
        <DialogTitle testID="switch-confirm-title">{title}</DialogTitle>
        {(layout === 'stack' || !!description || hasSummary || lines.length > 0) && (
          <DialogBody testID="switch-confirm-body">
            {!!description && <DialogDescription testID="switch-confirm-description">{description}</DialogDescription>}
            {hasSummary && <View testID="switch-confirm-summary">{summary}</View>}
            {lines.length > 0 && (
              <View testID="switch-confirm-warnings" className="gap-1">
                {lines.map((line) => (
                  <Text key={line.code} testID={`switch-warning-${line.code}`} className="text-muted-foreground">{line.text}</Text>
                ))}
              </View>
            )}
            {layout === 'stack' && <>{printError}{confirmButton}{closeButton}{handoverButton}{cancelButton}</>}
          </DialogBody>
        )}
        {layout === 'footer' && printError}
        {layout === 'footer' && (
          <View testID="switch-confirm-footer" className="flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
            {cancelButton}{closeFirst ? confirmButton : handoverButton}{closeFirst ? closeButton : confirmButton}
          </View>
        )}
      </DialogContent>
    </Dialog>
  );
}
