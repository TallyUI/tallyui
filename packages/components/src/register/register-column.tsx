import { useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import type { useRegisterSession } from '@tallyui/pos';

import { useT } from '../i18n';
import { errorText } from '../lib/error-text';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/skeleton';
import { Text } from '../ui/text';
import { OpenRegisterCard, type OpenRegisterCardProps } from './open-register-card';
import { RegisterPicker, type RegisterPickerRegister } from './register-picker';

export interface RegisterColumnProps {
  /** `useRegisterSession`'s return value: decides the picker/open/counting/selling swap. */
  register: ReturnType<typeof useRegisterSession>;
  /** The register this till is bound to, the same value passed into `useRegisterSession`; `null`
   * means unbound, since the hook's own return carries no such field (it's the app's input, not
   * its output). */
  registerId: string | null;
  registers: RegisterPickerRegister[];
  onPick: (id: string) => void;
  /** Passed to the picker as `switchHint`: v2's "Change it later" footnote under the rows. */
  pickerSwitchHint?: boolean;
  /** Passed to the picker as `unreachable`. */
  pickerUnreachable?: boolean;
  /** Passed to the picker as `onRetry`. */
  onPickerRetry?: () => void;
  /** Passed to the picker as `onOpenGuide`. */
  onOpenRegisterGuide?: () => void;
  /** ISO 4217 code, forwarded to `OpenRegisterCard`. */
  currency: string;
  configuredFloatMinor?: number | null;
  openCard?: Pick<OpenRegisterCardProps, 'keypad' | 'onLastClosure' | 'onOpened' | 'onChooseRegister'>;
  /** Rendered instead of `children` while a session is counting (Job B fills this), and while its close is in flight
   * (`register.closing`). A closed session that isn't closing shows the Finish-closing card instead, whose button has
   * `nativeID="register-column-finish-close-button"`, so an app's `onPressPill` can focus it on the web. */
  countSlot?: ReactNode;
  /** Whether the cart has no lines; gates the overdue Close register offer (LEDGER 53). */
  cartEmpty?: boolean;
  /** The cart, shown once a register is bound, open, and not counting. */
  children: ReactNode;
}

/**
 * Swaps the cart column's content for register selection, opening or counting when the till
 * needs it, offering Close register when an open session runs overdue with nothing left to
 * sell. Port provenance (ADR-032 amendment 1): WCPOS `next` `3b5331b5c`'s cart-column register
 * swap (LEDGER 53), composed here as one small component rather than inline cart-screen logic.
 * A bound register shows three row skeletons while its session loads.
 */
export function RegisterColumn({
  register,
  registerId,
  registers,
  onPick,
  pickerSwitchHint,
  pickerUnreachable,
  onPickerRetry,
  onOpenRegisterGuide,
  currency,
  configuredFloatMinor,
  openCard,
  countSlot,
  cartEmpty,
  children,
}: RegisterColumnProps) {
  const [finishing, setFinishing] = useState(false); // Lifted, so the card stays up through its own close.
  if (registerId === null) {
    return (
      <RegisterPicker
        registers={registers} onPick={onPick} switchHint={pickerSwitchHint}
        unreachable={pickerUnreachable} onRetry={onPickerRetry} onOpenGuide={onOpenRegisterGuide} timezone={register.timezone} className="flex-1"
      />
    );
  }
  if (register.loading) {
    return (
      <View testID="register-column-loading" className="gap-2 p-2">
        {[0, 1, 2].map((row) => <Skeleton key={row} shape="row" />)}
      </View>
    );
  }
  if (register.session?.status === 'closed') {
    // A close in flight stores the session closed before its closure lands: unless the card started it, not an unfinished close.
    return register.closing && !finishing ? <>{countSlot}</> : <FinishClose register={register} busy={finishing} setBusy={setFinishing} />;
  }
  if (!register.session) {
    return <OpenRegisterCard register={register} currency={currency} configuredFloatMinor={configuredFloatMinor} className="flex-1" {...openCard} />;
  }
  if (register.session.status === 'counting') {
    return <>{countSlot}</>;
  }
  return (
    <View testID="register-column" className="flex-1">
      {register.overdue && cartEmpty && <OverdueBanner register={register} />}
      {children}
    </View>
  );
}

/** Offers Close register for an overdue session, and says why when the register refuses, as while a sale is still being saved (#3490). */
function OverdueBanner({ register }: { register: ReturnType<typeof useRegisterSession> }) {
  const t = useT();
  const [error, setError] = useState('');
  const starting = useRef(false); // Synchronous: two presses before a render start one count.
  const close = async () => {
    if (starting.current) return;
    starting.current = true;
    setError('');
    try { await register.actions.startCounting(); }
    catch (e) { setError(errorText(t, e)); }
    finally { starting.current = false; }
  };
  return (
    <View testID="register-column-overdue" className="bg-warning/10 flex-row items-center justify-between gap-2 px-3 py-2">
      <View className="flex-1">
        <Text>{t('register_column.overdue')}</Text>
        {!!error && <Text testID="register-column-overdue-error" className="text-destructive">{error}</Text>}
      </View>
      <Button testID="register-column-close-overdue" variant="outline" className="min-h-11" onPress={close}>
        <Text>{t('common.close_register')}</Text>
      </Button>
    </View>
  );
}

/**
 * `currentSession` (`use-register-session.ts` ~110-125) can return a closed session whose closure
 * row was never written: an unapplied reservation's session, or a closed session with no closure
 * row. `openSession` then refuses with `RegisterCloseIncompleteError`, so the cashier is stuck
 * behind the cart unless this offers a way to resume the close.
 */
function FinishClose({ register, busy, setBusy }: { register: ReturnType<typeof useRegisterSession>; busy: boolean; setBusy: (busy: boolean) => void }) {
  const t = useT();
  const [error, setError] = useState('');
  const finish = async () => {
    setBusy(true);
    setError('');
    try {
      // A resumed close: the store keeps the count persisted on the session (a retry's count is
      // ignored for a session already closed), and the approval gate doesn't run again.
      await register.actions.closeSession({ counted: register.session?.counted ?? {} });
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View testID="register-column-finish-close" className="flex-1 gap-3 p-4">
      <Text>{t('register_column.unfinished_close')}</Text>
      <Button testID="register-column-finish-close-button" nativeID="register-column-finish-close-button" disabled={busy} onPress={finish}>
        <Text>{t('register_column.finish_closing')}</Text>
      </Button>
      {!!error && (
        <Text testID="register-column-finish-close-error" className="text-destructive">
          {error}
        </Text>
      )}
    </View>
  );
}
