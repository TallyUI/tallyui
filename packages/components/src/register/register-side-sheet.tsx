import { Fragment, useState } from 'react';
import { View } from 'react-native';
import type { TFunction } from 'i18next';
import type { CashMovement, DrawerTerm, DrawerTerms, RegisterSession } from '@tallyui/pos';
import { isCashReturnId } from '@tallyui/pos';

import { useFormatMoney } from '@tallyui/core';
import { useT } from '../i18n';
import { useIsPhone } from '../lib/use-is-phone';
import { zoneOption } from '../lib/zone-option';
import { useHeroFigureStyle } from '../scale/hero-figure';
import { Avatar, avatarInitials } from '../ui/avatar';
import { Button } from '../ui/button';
import { DialogDescription, DialogTitle } from '../ui/dialog';
import { CashRegisterIcon } from '../ui/icon/cash-register-icon';
import { ChevronDownIcon } from '../ui/icon/chevron-down-icon';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';
import { PrinterIcon } from '../ui/icon/printer-icon';
import { Text } from '../ui/text';
import { ToneDisc } from '../ui/tone-disc';
import { tenderText } from './register-count';

/** HH:mm in every language, in the store's zone. `toLocaleTimeString` does not throw on a date that cannot be read. */
const clock = (date: Date, timezone?: string) => date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...zoneOption(timezone) });

/** v2's ageLabel (register-bar.helpers.ts): whole minutes from `fromMs` to `toMs`, "5 m" or "1 h 5 m", never negative. */
export function ageText(t: TFunction, fromMs: number, toMs: number): string {
  const minutes = Math.max(0, Math.floor((toMs - fromMs) / 60_000));
  return minutes >= 60 ? t('register_side.age_hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 }) : t('register_side.age_minutes', { minutes });
}

/**
 * v2's header line (`register-panel.tsx:318-326`): store · open since {time} (or closed {time})
 * · age · opener. The session row holds only the opener's id, never a name, so the host may name
 * the opener (`openerName`); otherwise it is v2's own fallback, "Cashier" (`register.unknown_cashier`).
 */
export function describeSession(t: TFunction, session: RegisterSession | null, storeName: string | undefined, now: Date, openerName?: string, timezone?: string) {
  const parts = [storeName];
  if (session) {
    const opened = new Date(session.opened_at_gmt);
    const closed = session.status === 'closed' && session.closed_at_gmt ? new Date(session.closed_at_gmt) : null;
    parts.push(closed ? t('register_side.closed_at', { time: clock(closed, timezone) }) : t('register_side.open_since', { time: clock(opened, timezone) }),
      ageText(t, opened.getTime(), (closed ?? now).getTime()),
      openerName || t('register_side.cashier_fallback'));
  }
  return parts.filter(Boolean).join(t('common.detail_separator'));
}

/** The sheet's title block: the register mark, the register's name and the header line. */
export function RegisterSideHeader({ session, registerName, storeName, now, openedBy, timezone }: {
  session: RegisterSession | null; registerName?: string; storeName?: string; now?: () => Date;
  openedBy?: { name: string; avatar?: string }; timezone?: string;
}) {
  const t = useT();
  return (
    <View className="flex-1 flex-row items-center gap-3">
      <ToneDisc tone="muted" icon={CashRegisterIcon} size="sm" testID="register-panel-mark" />
      <View className="flex-1 gap-1">
        <DialogTitle testID="register-panel-title">
          <Text testID="register-panel-amount">{registerName ?? t('register_panel.register')}</Text>
        </DialogTitle>
        <DialogDescription testID="register-panel-description">
          {describeSession(t, session, storeName, now ? now() : new Date(), openedBy?.name, timezone)}
        </DialogDescription>
      </View>
    </View>
  );
}

/** v2's opener line (`user-sheet.tsx:141-159`): "opened HH:MM by" and the opener's avatar or initials. */
export function RegisterSideOpener({ session, openedBy, timezone }: { session: RegisterSession; openedBy: { name: string; avatar?: string }; timezone?: string }) {
  const t = useT();
  return (
    <View testID="register-panel-opened-by" className="flex-row items-center gap-1">
      <Text className="text-muted-foreground text-sm">{t('register_side.opened_by', { time: clock(new Date(session.opened_at_gmt), timezone) })}</Text>
      <Avatar
        size="sm"
        tone="primary"
        src={openedBy.avatar}
        alt={openedBy.name}
        fallback={avatarInitials(openedBy.name)}
        accessibilityLabel={openedBy.name}
        testID="register-panel-opener-avatar"
      />
    </View>
  );
}


/**
 * The fixed footer: Cancel, Print X-report (when the host prints one; off while blind, without a
 * session or while printing, and v2's "Printing failed. Try again." on a rejection) and Close
 * register. v2's overdue label needs the close time, which `useRegisterSession` does not return.
 */
export function RegisterSideFooter({ canPrint, onPrintXReport, canClose, onClose, onCancel }: {
  canPrint: boolean; onPrintXReport?: () => void | Promise<void>; canClose: boolean; onClose: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  // v2's useIsPhone: under 768 wide or 480 tall (the layout viewport on web, so an on-screen keyboard does not flip it).
  const phone = useIsPhone();
  const buttonClass = phone ? 'min-h-14 w-full px-6' : 'min-h-14 px-6';
  const [printing, setPrinting] = useState(false);
  const [failed, setFailed] = useState(false);
  const print = async (run: () => void | Promise<void>) => {
    setPrinting(true);
    setFailed(false);
    try {
      await run();
    } catch {
      setFailed(true);
    } finally {
      setPrinting(false);
    }
  };
  const cancel = (
    <Button testID="register-panel-cancel" variant="outline" className={buttonClass} onPress={onCancel}>
      <Text className="text-lg">{t('common.cancel')}</Text>
    </Button>
  );
  const close = (
    <Button testID="register-panel-close" className={buttonClass} disabled={!canClose} onPress={onClose}>
      <Text className="text-lg">{t('common.close_register')}</Text>
    </Button>
  );
  return (
    <View testID="register-panel-footer" className="gap-2 border-t border-border px-4 pt-4 pb-4">
      {failed && <Text testID="register-panel-print-error" className="text-destructive">{t('register_side.print_failed')}</Text>}
      <View className={phone ? 'flex-col gap-2' : 'flex-row justify-end gap-2'}>
        {phone ? close : cancel}
        {onPrintXReport && (
          <Button
            testID="register-panel-print"
            variant="outline"
            className={buttonClass}
            disabled={!canPrint || printing}
            onPress={() => void print(onPrintXReport)}
          >
            <PrinterIcon size={18} />
            <Text className="text-lg">{t('register_side.print_x_report')}</Text>
          </Button>
        )}
        {phone ? cancel : close}
      </View>
    </View>
  );
}

function Line({ label, amount }: { label: string; amount?: string }) {
  return (
    <View className="min-h-11 flex-row items-center justify-between gap-2 border-b border-border px-2.5">
      <Text>{label}</Text>
      {amount !== undefined && <Text className="tabular-nums">{amount}</Text>}
    </View>
  );
}

function ToggleRow({ testID, label, amount, open, onPress }: {
  testID: string; label: string; amount: string; open: boolean; onPress: () => void;
}) {
  return (
    <Button variant="ghost" testID={testID} aria-expanded={open} onPress={onPress}
      className="h-auto min-h-11 w-full flex-row items-center justify-between gap-2 rounded-none px-2.5">
      <Text className="flex-1 text-base font-normal web:whitespace-normal">{label}</Text>
      <View className="flex-row items-center gap-2">
        <Text className="tabular-nums text-base font-normal web:whitespace-normal">{amount}</Text>
        {open ? <ChevronDownIcon size={16} /> : <ChevronRightIcon size={16} />}
      </View>
    </Button>
  );
}

interface FiguresProps {
  terms: DrawerTerms | null;
  blind: boolean;
  currency: string;
}

/** The hero (cash expected, "in the drawer") and the session sales line; `—` and no sales while blind. */
export function RegisterSideHero({ terms, blind, currency, salesCount }: FiguresProps & { salesCount: number }) {
  const hero = useHeroFigureStyle();
  const t = useT();
  const formatMoney = useFormatMoney();
  const shown = !blind && terms ? terms : null;
  return (
    <View className="gap-1">
      <View testID="register-panel-hero" className="gap-1">
        <Text className="text-muted-foreground">{t('register_side.in_the_drawer')}</Text>
        <Text testID="register-panel-hero-figure" className="font-bold tabular-nums" style={hero}>
          {shown ? formatMoney({ amount: shown.expected.cash ?? 0, currency }) : '—'}
        </Text>
      </View>
      {shown && (
        <Text testID="register-panel-session-sales" className="text-muted-foreground">
          {t('register_side.session_sales')}{' '}
          <Text className="font-semibold text-foreground tabular-nums">
            {formatMoney({ amount: shown.sessionSalesMinor, currency })}
          </Text>
          {t('common.detail_separator')}{t('register_side.sales_count', { count: salesCount })}
        </Text>
      )}
    </View>
  );
}

/**
 * The drawer ledger (v2 `register-panel.tsx:450-536`) and Other tenders; nothing while blind. Expected in the drawer
 * toggles the lines that make it up (v2 docs `pos/reconciliation.mdx:56`), closed at first.
 * Other tenders lists non-cash methods whose net is not zero, each with its count.
 */
export function RegisterSideLedger({ terms, blind, currency, movements, onUndo, undoDisabled, refusedMovementIds }: FiguresProps & {
  movements?: readonly CashMovement[];
  onUndo?: (id: string) => void;
  undoDisabled?: boolean;
  refusedMovementIds?: ReadonlySet<string>;
}) {
  const t = useT();
  const formatMoney = useFormatMoney();
  const [open, setOpen] = useState(false);
  const [othersOpen, setOthersOpen] = useState(false);
  if (blind || !terms) return null;
  const money = (amount: number) => formatMoney({ amount, currency }) ?? '';
  const rows = [
    { labelKey: 'register_side.cash_sales', term: terms.cashSales, sign: '' },
    { labelKey: 'register_side.cash_refunds', term: terms.cashRefunds, sign: '−' },
    // #1537: refunds of an earlier session paid out from this drawer.
    { labelKey: 'register_side.late_refunds', term: terms.lateCashRefunds, sign: '−' },
    { labelKey: 'register.paid_in', term: terms.paidIn, sign: '', type: 'paid_in' },
    { labelKey: 'register.paid_out', term: terms.paidOut, sign: '−', type: 'paid_out' },
  ].filter((row) => row.term.count > 0);
  const lines = terms.noSales > 0
    ? [...rows, { labelKey: 'register.no_sale', term: null, sign: '', type: 'no_sale' }]
    : rows;
  // v2 register-panel.tsx:211-213 leaves out zero-net methods.
  const others: { key: string; method: string; term: DrawerTerm & { name?: string } }[] = [
    ...Object.entries(terms.otherTenders).map(([method, term]) => ({ key: `till:${method}`, method, term })),
    ...Object.entries(terms.pageTenders ?? {}).map(([method, term]) => ({ key: `page:${method}`, method, term })),
  ].filter(({ term }) => term.amountMinor !== 0);
  return (
    <>
      <View testID="register-panel-ledger">
        <ToggleRow testID="register-panel-expected" label={t('register_panel.expected_in_drawer')}
          amount={money(terms.expected.cash ?? 0)} open={open} onPress={() => setOpen(!open)} />
        {open && <View testID="register-panel-ledger-lines">
          <Line label={t('register_side.float')} amount={money(terms.floatMinor)} />
          {lines.map(({ labelKey, term, sign, type }) => (
            <Fragment key={labelKey}>
              <Line label={t('register.label_count', { label: t(labelKey), number: term ? term.count : terms.noSales })}
                amount={term ? `${sign}${money(term.amountMinor)}` : undefined} />
              {type && movements?.filter((row) => row.type === type).map((row) => (
                <View key={row.id} className="min-h-11 flex-row items-center gap-2 border-b border-border pl-7 pr-2.5">
                  <Text testID={`movement-row-${row.id}`} numberOfLines={1} className="min-w-0 flex-1">{row.reason}</Text>
                  {refusedMovementIds?.has(row.id) && <Text testID={`movement-refused-${row.id}`} className="text-destructive text-sm font-semibold">{t('register_panel.movement_refused')}</Text>}
                  {row.type !== 'no_sale' && <Text className="tabular-nums">{sign}{money(row.amountMinor)}</Text>}
                  {onUndo && !isCashReturnId(row.id) && (
                    <Button variant="ghost" size="sm" className="min-h-11" testID={`movement-void-${row.id}`}
                      disabled={undoDisabled} onPress={() => onUndo(row.id)}>
                      <Text>{t('register_panel.undo')}</Text>
                    </Button>
                  )}
                </View>
              ))}
            </Fragment>
          ))}
        </View>}
      </View>
      {others.length > 0 && (
        <View testID="register-panel-other-tenders">
          <ToggleRow testID="register-panel-other-tenders-toggle" label={t('register_panel.other_tenders')}
            amount={money(others.reduce((sum, { term }) => sum + term.amountMinor, 0))}
            open={othersOpen} onPress={() => setOthersOpen(!othersOpen)} />
          {othersOpen && <View testID="register-panel-other-tenders-lines">
            {others.map(({ key, method, term }) => (
              <Line key={key} label={t('register.label_count', { label: term.name ?? tenderText(method, t), number: term.count })} amount={money(term.amountMinor)} />
            ))}
          </View>}
        </View>
      )}
      {terms.cardsToCheck && terms.cardsToCheck.count > 0 && <View testID="register-panel-cards-to-check">
        <Line label={t('register.label_count', { label: t('register_panel.cards_to_check'), number: terms.cardsToCheck.count })} amount={money(terms.cardsToCheck.amountMinor)} />
      </View>}
      {terms.terminalRefundsOwed && terms.terminalRefundsOwed.count > 0 && <View testID="register-panel-terminal-refunds-owed">
        <Line label={t('register.label_count', { label: t('register_panel.refunds_owed'), number: terms.terminalRefundsOwed.count })} amount={money(terms.terminalRefundsOwed.amountMinor)} />
      </View>}
    </>
  );
}
