import { type ReactNode, useRef, useState } from 'react';
import { Platform, ScrollView, useWindowDimensions, View } from 'react-native';
import { Path } from 'react-native-svg';
import type { ApprovalNeeded, MovementType, useRegisterSession } from '@tallyui/pos';
import { countVariance, isCashReturnId } from '@tallyui/pos';

import { useFormatMoney } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useIntlLocale, useT } from '../i18n';
import { draws } from '../lib/draws';
import { errorText } from '../lib/error-text';
import { zoneOption } from '../lib/zone-option';
import { Button } from '../ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '../ui/dialog';
import { IconButton } from '../ui/icon-button';
import { CashRegisterIcon } from '../ui/icon/cash-register-icon';
import { createSvgIcon } from '../ui/icon/svg-icon';
import { XIcon } from '../ui/icon/x-icon';
import { Text } from '../ui/text';
import { MovementSheet } from './movement-sheet';
import { tenderText } from './register-count';
import { RegisterSideFooter, RegisterSideHeader, RegisterSideHero, RegisterSideLedger, RegisterSideOpener } from './register-side-sheet';

/** Margin kept clear above and below the dialog (LEDGER-free layout fix, 2026-09-28 review):
 * a phone-height viewport must never let the panel's top go under the page header. */
const DIALOG_VERTICAL_MARGIN = 64;

// Drawn for TallyUI after v2's register tiles (screens/v2/register.jpg); no generic icon name, so an icon set keeps this drawing.
const PaidInIcon = createSvgIcon('PaidInIcon', () => (
  <>
    <Path d="M8 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2" />
    <Path d="M4 14h4l1.5 2h5l1.5-2h4" />
    <Path d="M12 3v8" />
    <Path d="M9 8l3 3l3-3" />
  </>
));
const PaidOutIcon = createSvgIcon('PaidOutIcon', () => (
  <>
    <Path d="M8 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2" />
    <Path d="M4 14h4l1.5 2h5l1.5-2h4" />
    <Path d="M12 11V3" />
    <Path d="M9 6l3-3l3 3" />
  </>
));

export interface RegisterPanelProps {
  /** `useRegisterSession`'s return value: movements, `expected`, `blind`, and every action used here. */
  register: ReturnType<typeof useRegisterSession>;
  /** ISO 4217 code, for money display and movement amounts. */
  currency: string;
  /** Shown as the panel's title while blind counting hides the expected amount. */
  registerName?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * The host's gate for a closure the store refused (`register.approvalNeeded`, ADR-082 d7): it
   * gets the refusal, including `liveAtStore`, and returns a new proof and approver, or `null`
   * to leave it. Its result goes to `actions.reapproveClosure`. Without it, the card has no button.
   */
  reapprove?: (needed: ApprovalNeeded) => Promise<{ approvedBy: string; approval: string } | null>;
  className?: string;
  /**
   * `'dialog'` (the default) is the centred panel; `'side'` is WCPOS v2's right-hand sheet (Paul,
   * 2026-10-30: "Cashier and Register modal come from the right"): the cash expected, session
   * sales, the drawer ledger, Other tenders, and a Print X-report / Close register footer.
   * The side sheet lists each movement and its Undo under its line in the Expected ledger.
   */
  presentation?: 'dialog' | 'side';
  /** `'side'`: the store's name, first in the header line. */
  storeName?: string;
  /** `'side'`: builds and prints the X-report (`buildXReportDocument`); a rejection shows "Printing failed. Try again.". Without it, there is no button. */
  onPrintXReport?: () => void | Promise<void>;
  /** `'side'`: the clock for the session's age; defaults to `new Date()`. */
  now?: () => Date;
  /**
   * `'side'`: who opened the session (WCPOS v2's opener: its display name and avatar URL). Its name
   * ends the header line in place of "Cashier", and v2's "opened HH:MM by" line with its avatar (or
   * initials) sits under the drawer figure. Without it, the header reads "Cashier" and there is no line.
   */
  openedBy?: { name: string; avatar?: string };
  /** Replaces MovementSheet's default reason chips per movement type (`MovementSheet.reasons`); a type left out keeps v2's defaults. */
  movementReasons?: Partial<Record<MovementType, readonly string[]>>;
  /** Passed to MovementSheet's `keypad`: Paid in / Paid out take the amount on a keypad, as v2 does. Default false. */
  movementKeypad?: boolean;
  /** v2's Pay in / Pay out as a step inside the panel: the chosen movement's form (MovementSheet `inline`) replaces the panel body and its Back returns to the panel; the header and dismiss stay. Default false: the movement opens in its own Dialog over the panel. */
  movementInline?: boolean;
  /** Passed to MovementSheet's `onOpenDrawer`: a recorded no-sale calls it to open the cash drawer. Without it, a no-sale only records the row. */
  onOpenDrawer?: (() => void) | (() => Promise<void>);
  /** The host's notices, drawn at the top of the panel body, above the approval card and the figures, in both presentations; hidden while an inline movement step shows. WCPOS v2 keeps its refused-update notice here. The panel draws no frame around it. While notices are given, the panel shows even with no session and no closure. A value that draws nothing (undefined, null, a boolean, '', 0, an empty array or fragment) is no notice: it draws no notices container and does not keep the panel showing. */
  notices?: ReactNode;
  /** Ids of movements the host's outbox refused. Each such movement row (Paid in, Paid out or No sale) gets a 'Refused' mark beside its text. The row itself is unchanged. */
  refusedMovementIds?: ReadonlySet<string>;
}

/**
 * The register's drawer panel: expected figures, cash movements with Undo, and Close register.
 * Port provenance (ADR-032 amendment 1): WCPOS `next` `3b5331b5c` `register-panel.tsx` (LEDGER
 * 54, 56, 58); `presentation="side"` follows WCPOS v2's side sheet (TallyUI#716).
 * The side sheet lists each movement and its Undo under its line in the Expected ledger.
 * `movementInline` shows Pay in / Pay out / No sale as a step inside the panel, as WCPOS v2 does (TallyUI#1958).
 *
 * Leaves out (registers job c2 or a later job, per `useRegisterSession`'s own "Not ported"
 * note): refused-movement Retry and "Unsynced" (the host owns the outbox: it passes its notice
 * as `notices` and marks refused rows with `refusedMovementIds`), the
 * Z, reprint and the print sheet, and the Reports deep link.
 */
export function RegisterPanel({
  register, currency, registerName, open, onOpenChange, reapprove, className, presentation = 'dialog', storeName, onPrintXReport, now, openedBy, movementReasons,
  movementKeypad,
  movementInline,
  onOpenDrawer,
  notices,
  refusedMovementIds,
}: RegisterPanelProps) {
  const t = useT();
  const locale = useIntlLocale();
  const formatMoney = useFormatMoney();
  const { session, expected, salesCount, blind, movements, lastClosure, approvalNeeded, actions, terms } = register;
  const side = presentation === 'side';
  const [reapproving, setReapproving] = useState(false);
  const otherTenders = Object.entries(expected).filter(([method, amount]) => method !== 'cash' && amount !== 0);
  const { height: windowHeight } = useWindowDimensions();
  const maxHeight = Math.max(280, windowHeight - DIALOG_VERTICAL_MARGIN);
  const [movementType, setMovementType] = useState<MovementType | null>(null);
  // Reopening can start a second recording before the first settles. Count both so the first cannot clear the Escape guard.
  const recordings = useRef(0);
  const starting = useRef(false); // Synchronous: two presses on Close register before a render start one count.
  const step = !!movementInline && movementType !== null;
  // A closed panel forgets its inline step, so reopening shows the overview (#2306 review). React's
  // "adjust state when a prop changes" pattern: set during render, guarded so it settles in one pass.
  if (movementInline && !open && movementType !== null) setMovementType(null);
  // Web (#2308): a step closed by Back, Escape or a recorded movement hands focus back to its trigger. The panel's
  // content commits through the Portal a render later, so the trigger's ref callback focuses it once it attaches.
  const returnTo = useRef<MovementType | null>(null);
  const closeStep = () => {
    returnTo.current = movementType;
    setMovementType(null);
  };
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState('');
  // Closing the panel drops the refusal the cashier has read; one that arrives while it is closed waits for the next opening.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) setError('');
  }
  const attempt = async (action: () => Promise<unknown>) => {
    setError('');
    try {
      await action();
    } catch (e) {
      setError(errorText(t, e));
    }
  };
  const hasNotices = draws(notices);
  // Besides a session or a written closure, a host notice (for example a refused movement in the host's outbox) also keeps it worth showing.
  if (!session && !lastClosure && !hasNotices) return null;
  const closureParts: (string | undefined)[] = [];
  if (lastClosure) {
    closureParts.push(t('register.closure_n', { n: lastClosure.number }));
    const date = new Date(lastClosure.closed_at);
    if (!Number.isNaN(date.getTime())) closureParts.push(date.toLocaleDateString(locale, { day: 'numeric', month: 'short', ...zoneOption(register.timezone) }));
    const cash = lastClosure.counted.cash;
    if (!blind && typeof cash === 'number') {
      const varianceMinor = lastClosure.variance.cash ?? countVariance(cash, lastClosure.expected.cash ?? 0);
      closureParts.push(formatMoney({ amount: cash, currency }),
        t(varianceMinor === 0 ? 'register_count.exact' : varianceMinor < 0 ? 'register_count.short' : 'register_count.over'));
    }
  }
  // Voided and reversal rows are hidden from the active list (LEDGER 58): the audit trail keeps
  // them, but the cashier sees only what's still standing.
  const activeMovements = movements.filter(
    (row) => row.type !== 'void' && !row.voided_by && !movements.some((entry) => entry.voids === row.id),
  );
  const closeRegister = () =>
    // A count that already runs (started elsewhere) needs no second start: closing the panel shows it.
    starting.current ? undefined : session?.status === 'counting' ? onOpenChange(false) : attempt(async () => {
      starting.current = true;
      try {
        await actions.startCounting();
        onOpenChange(false);
      } finally { starting.current = false; }
    });
  const closeButton = (
    <DialogClose asChild>
      <IconButton variant="ghost" size="sm" className={side ? 'absolute right-1 top-1 h-11 w-11' : 'absolute right-1 top-3 h-11 w-11'} testID="register-panel-dismiss" accessibilityLabel={t('register_panel.close_panel')}>
        <XIcon size={side ? 16 : 18} />
      </IconButton>
    </DialogClose>
  );
  // The side sheet is full height, so it needs no cap; its header and footer stay put, and only the body scrolls.
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        testID="register-panel"
        side={side ? 'right' : 'center'}
        className={`flex-col overflow-hidden ${side ? 'gap-0 p-0 ' : ''}${className ?? ''}`}
        style={side ? undefined : { maxHeight }}
        // Escape acts like Back (#2375), which is disabled while recording.
        onEscapeKeyDown={step ? (event) => {
          event.preventDefault();
          if (recordings.current === 0) closeStep();
        } : undefined}
      >
        {/* The heading stays visible; a phone-height viewport must never push it under the page
            header (the Front desk review, 2026-09-28) — only the body below it scrolls. */}
        {side ? (
          <View className="relative flex-row items-center gap-2 py-4 pl-4 pr-14">
            <RegisterSideHeader session={session} registerName={registerName} storeName={storeName} now={now} openedBy={openedBy} timezone={register.timezone} />
            {closeButton}
          </View>
        ) : (
          <>
            <DialogTitle testID="register-panel-amount" className="pr-6">{registerName ?? t('register_panel.register')}</DialogTitle>
            {closeButton}
          </>
        )}
        {/* v2 register.jpg shows the count only in the session line when it is visible. */}
        {!step && !(side && !blind && terms) && (
          <Text testID="register-panel-sales-count" className={side ? 'px-4' : undefined}>{t('register_panel.sales_this_session', { count: salesCount })}</Text>
        )}
        <ScrollView testID="register-panel-body" keyboardShouldPersistTaps="handled" className="flex-1"
          contentContainerClassName={cn(side ? 'gap-4 px-4 pb-4' : 'gap-3', step && movementType && 'grow')}>
          {step && movementType ? (
            <MovementSheet
              inline
              autoFocus={Platform.OS === 'web'}
              register={{
                ...register,
                actions: {
                  ...actions,
                  recordMovement: async (movement) => {
                    recordings.current += 1;
                    try {
                      return await actions.recordMovement(movement);
                    } finally {
                      recordings.current -= 1;
                    }
                  },
                },
              }}
              type={movementType}
              currency={currency}
              registerName={registerName}
              reasons={movementReasons?.[movementType]}
              keypad={movementKeypad}
              onOpenDrawer={onOpenDrawer}
              onOpenChange={(value) => {
                if (!value) closeStep();
              }}
            />
          ) : <>
          {hasNotices && <View testID="register-panel-notices" className="gap-2">{notices}</View>}
          {/* Here, not in RegisterCount: a refused closure's session is already closed, and the
              panel is what still shows once a closure exists. Title and button: WCPOS v2's
              `register.approval_needed` and `register.approve` (monorepo core.json:2974-2976). */}
          {approvalNeeded && (
            <View testID="register-panel-reapproval" className="bg-warning/10 gap-2 rounded-md p-3">
              <Text className="font-semibold">{t('register_panel.approval_needed')}</Text>
              <Text>{t('register_panel.approval_refused')}</Text>
              {reapprove && (
                <Button
                  testID="register-panel-reapprove"
                  variant="outline"
                  className="min-h-11"
                  disabled={reapproving}
                  onPress={() =>
                    attempt(async () => {
                      setReapproving(true);
                      try {
                        const result = await reapprove(approvalNeeded);
                        if (!result) return;
                        await actions.reapproveClosure({
                          closureId: approvalNeeded.closureId, approval: result.approval, approvedBy: result.approvedBy,
                        });
                      } finally {
                        setReapproving(false);
                      }
                    })
                  }
                >
                  <Text>{t('register_panel.approve')}</Text>
                </Button>
              )}
            </View>
          )}
          {side && <RegisterSideHero terms={terms} blind={blind} currency={currency} salesCount={salesCount} />}
          {side && session && openedBy && <RegisterSideOpener session={session} openedBy={openedBy} timezone={register.timezone} />}
          <View className="flex-row gap-2">
            {(['paid_in', 'paid_out', 'no_sale'] as const).map((type) => (
              <Button
                key={type}
                ref={(node) => {
                  if (!node || returnTo.current !== type) return;
                  returnTo.current = null;
                  if (Platform.OS === 'web') node.focus();
                }}
                testID={`register-panel-${type.replace('_', '-')}`}
                className="h-auto min-h-14 flex-1 flex-col gap-1 py-2"
                variant="outline"
                disabled={session?.status !== 'open'}
                onPress={() => setMovementType(type)}
              >
                {type === 'paid_in' ? <PaidInIcon size={18} /> : type === 'paid_out' ? <PaidOutIcon size={18} /> : <CashRegisterIcon size={18} />}
                <Text>{type === 'paid_in' ? t('register.paid_in') : type === 'paid_out' ? t('register.paid_out') : t('register.no_sale')}</Text>
              </Button>
            ))}
          </View>
          {side && <RegisterSideLedger
            terms={terms} blind={blind} currency={currency}
            movements={activeMovements}
            onUndo={(id) => attempt(() => actions.voidMovement(id))}
            undoDisabled={session?.status !== 'open'}
            refusedMovementIds={refusedMovementIds}
          />}
          {!side && !blind && (
            <View testID="register-panel-expected" className="gap-1">
              <Text className="text-muted-foreground text-sm font-semibold">{t('register_panel.expected_in_drawer')}</Text>
              {Object.entries(expected).filter(([method]) => method === 'cash').map(([method, amount]) => (
                <View key={method} className="min-h-11 flex-row items-center justify-between">
                  <Text>{tenderText('cash', t)}</Text>
                  <Text className="tabular-nums">{formatMoney({ amount, currency })}</Text>
                </View>
              ))}
            </View>
          )}
          {!side && !blind && otherTenders.length > 0 && (
            <View testID="register-panel-other-tenders" className="gap-1">
              <Text className="text-muted-foreground text-sm font-semibold">{t('register_panel.other_tenders')}</Text>
              {otherTenders.map(([method, amount]) => (
                <View key={method} className="min-h-11 flex-row items-center justify-between">
                  <Text>{tenderText(method, t)}</Text>
                  <Text className="tabular-nums">{formatMoney({ amount, currency })}</Text>
                </View>
              ))}
            </View>
          )}
          {!side && !blind && terms?.cardsToCheck && terms.cardsToCheck.count > 0 && (
            <View testID="register-panel-cards-to-check" className="min-h-11 flex-row items-center justify-between">
              <Text>{t('register.label_count', { label: t('register_panel.cards_to_check'), number: terms.cardsToCheck.count })}</Text>
              <Text className="tabular-nums">{formatMoney({ amount: terms.cardsToCheck.amountMinor, currency })}</Text>
            </View>
          )}
          {!side && !blind && terms?.terminalRefundsOwed && terms.terminalRefundsOwed.count > 0 && <View testID="register-panel-terminal-refunds-owed" className="min-h-11 flex-row items-center justify-between">
            <Text>{t('register.label_count', { label: t('register_panel.refunds_owed'), number: terms.terminalRefundsOwed.count })}</Text>
            <Text className="tabular-nums">{formatMoney({ amount: terms.terminalRefundsOwed.amountMinor, currency })}</Text></View>}
          {(!side || blind) && <>
          <Button
            testID="register-panel-movements"
            variant="ghost"
            className="min-h-11"
            onPress={() => setExpanded(!expanded)}
          >
            <Text>{t('register_panel.paid_in_out')}</Text>
          </Button>
          {expanded &&
            activeMovements.map((row) => {
              const type = row.type === 'paid_in' ? t('register.paid_in') : row.type === 'paid_out' ? t('register.paid_out') : t('register.no_sale');
              return <View key={row.id} className="min-h-11 flex-row items-center gap-2">
                <Text testID={`movement-row-${row.id}`} className="flex-1">
                  {blind ? type : t('register_panel.movement_line', { type, amount: formatMoney({ amount: row.amountMinor, currency }), reason: row.reason })}
                </Text>
                {refusedMovementIds?.has(row.id) && <Text testID={`movement-refused-${row.id}`} className="text-destructive text-sm font-semibold">{t('register_panel.movement_refused')}</Text>}
                {!isCashReturnId(row.id) && <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-11"
                  testID={`movement-void-${row.id}`}
                  disabled={session?.status !== 'open'}
                  onPress={() => attempt(() => actions.voidMovement(row.id))}
                >
                  <Text>{t('register_panel.undo')}</Text>
                </Button>}
              </View>;
            })}
          </>}
          {!!error && <Text className="text-destructive">{error}</Text>}
          {lastClosure && (
            <View testID="register-panel-last-closure" className="min-h-11 flex-row items-center justify-between gap-2 border-t border-border pt-3">
              <Text className="text-muted-foreground">{t('register.last_closure')}</Text>
              <Text testID="register-panel-last-closure-detail" className="tabular-nums">{closureParts.join(t('common.detail_separator'))}</Text>
            </View>
          )}
          {!side && (
            <Button testID="register-panel-close" disabled={!session} variant="outline" size="lg" onPress={closeRegister}>
              <Text>{t('common.close_register')}</Text>
            </Button>
          )}
          </>}
        </ScrollView>
        {!step && side && (
          <RegisterSideFooter canPrint={!blind && !!session} onPrintXReport={onPrintXReport} canClose={!!session} onClose={closeRegister} onCancel={() => onOpenChange(false)} />
        )}
        {!movementInline && movementType && (
          <MovementSheet
            register={register}
            type={movementType}
            currency={currency}
            registerName={registerName}
            reasons={movementReasons?.[movementType]}
            keypad={movementKeypad}
            onOpenDrawer={onOpenDrawer}
            onOpenChange={(value) => {
              if (!value) setMovementType(null);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
