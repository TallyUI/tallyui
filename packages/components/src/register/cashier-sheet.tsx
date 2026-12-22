import { Pressable, ScrollView, View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import { cn } from '@tallyui/theme';

import { useT } from '../i18n';
import { useIsPhone } from '../lib/use-is-phone';
import { PressVeil } from '../product/press-veil';
import { AGE_TICK_MS, useNowMs } from '../sale/open-sale-text';
import { Avatar, avatarInitials } from '../ui/avatar';
import { Button } from '../ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { IconButton } from '../ui/icon-button';
import { CashRegisterIcon } from '../ui/icon/cash-register-icon';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';
import { PlusIcon } from '../ui/icon/plus-icon';
import { XIcon } from '../ui/icon/x-icon';
import { Notice } from '../ui/notice';
import { Text } from '../ui/text';
import { ToneDisc } from '../ui/tone-disc';
import { ageText } from './register-side-sheet';

export type CashierSheetDrawer = {
  /** The door was pressed: the app opens its register panel. */ onOpen: () => void;
  /** v2's `busy` (a payment in progress, a busy switch): the door cannot be pressed. */ disabled?: boolean;
} & (
  | { state: 'closed'; /** The last closure's number, the store's own when acknowledged. Default "—". */ lastClosure?: string | number }
  | {
      state: 'open' | 'counting';
      /** Expected cash in integer minor units, a blind count's number of sales, or pending figures. */
      figure: { kind: 'cash'; amountMinor: number; currency: string } | { kind: 'blind'; salesCount: number } | { kind: 'pending' };
      /** The open time, already formatted ("HH:mm" in the store's zone). */
      openedAt: string;
      /** Who opened the drawer; absent when not recorded: the line reads "opened HH:mm" with no "by" and no avatar. */ opener?: { name: string; avatar?: string };
      /** Only when there is more than one register (v2 :182-185). */ registerName?: string;
      /** state "counting" only: when the count began, already formatted. Default "—". */ countingSince?: string;
    }
);

export interface CashierSheetCashier {
  id: string; name: string; avatar?: string;
  /** This cashier's open carts on this register; the line is hidden at 0 or undefined. */ openCarts?: number;
}
export interface CashierSheetHandTo {
  /** The other cashiers (the app leaves out the one signed in, as v2's UserRows does). */ cashiers: CashierSheetCashier[];
  /** A row was pressed: the app shows its `SwitchConfirm kind="cashier"`. The sheet stays open. */ onHandTo: (id: string) => void;
  /** v2's AddUserButton: the last row, "Another account…"; the app signs this cashier out so another can sign in. With it the section shows even with no other cashier (v2's empty state). */ onAnotherAccount?: () => void;
  /** v2's `busy` (a busy switch): every row is disabled. */ disabled?: boolean;
  /** v2's `countingHere`: a count is open on this register; rows are disabled and the header says why. */ counting?: boolean;
}
export interface CashierSheetPlace {
  /** The current store's or register's name. */ name: string;
  /** "Switch" was pressed: the app opens its own picker (`RegisterPicker` for registers). Absent hides the verb (v2 shows it with two or more). */ onSwitch?: () => void;
  /** Why Switch is held (v2: "Needs the store to switch" offline; the open-sale reason for registers). Drawn under the row unless `paying`, and disables Switch. */ heldReason?: string;
  /** v2's `busy`: Switch is disabled, with no line. */ disabled?: boolean;
}

export interface CashierSheetProps {
  cashier: { name: string; avatar?: string };
  /** The header line, already joined: store · register (when there are several) · "since HH:mm". The age follows it when `signedInAt` is given. */
  description?: string;
  /** When this cashier went on the till (epoch ms). The header line then ends with v2's time on the till ("5 m", "1 h 5 m"), ticking once a minute. No age when absent. */
  signedInAt?: number;
  /** "Your sales today", in integer minor units. Hidden when absent. */
  salesToday?: { amountMinor: number; currency: string; /** This cashier's number of sales today; shows "n sales" under the label. Hidden when absent. */ salesCount?: number };
  /** Sign out pressed. The sheet stays open; the app decides, after its `SwitchConfirm`. */
  onSignOut: () => void;
  /** v2's holds (a payment in progress, a busy switch): Sign out is disabled. */
  signOutDisabled?: boolean;
  onOpenChange: (open: boolean) => void;
  /** v2's drawer door under "Your sales today": the app's figures; pressing it opens the app's register panel. Hidden when absent. */
  drawer?: CashierSheetDrawer;
  /** v2's "Hand the till to": pressing a cashier row calls `onHandTo(id)`. Hidden without cashiers or an account action. */ handTo?: CashierSheetHandTo;
  /** v2's `paying` hold: shows "Finish the payment first" and disables the hand-to rows (Sign out keeps `signOutDisabled`). */ paying?: boolean;
  /** The sales the store has still to hear; the notice is hidden at 0 or undefined. */ awaitingStore?: number;
  /** The host's translated line under the count. An empty string keeps the default sentence. */ awaitingStoreDescription?: string;
  /** v2's Store row; hidden when absent. */ store?: CashierSheetPlace;
  /** v2's Register row; hidden when absent. The app passes it only when bound with two or more registers, as v2 does. */ register?: CashierSheetPlace;
  /** v2's foot row above the actions: the app's own links (its admin link). Hidden when absent or false. */ foot?: React.ReactNode;
  /** v2's footer Close: an outline button that calls `onOpenChange(false)`. Phone: Close above Sign out; wider: Sign out left, Close right. */ showClose?: boolean;
  /** v2's header ✕: closes the sheet through `onOpenChange(false)`. Default true; `false` hides it. */ showHeaderClose?: boolean;
}

function HeaderLine({ description, signedInAt }: { description?: string; signedInAt: number }) {
  const t = useT();
  const now = useNowMs(AGE_TICK_MS);
  return (
    <DialogDescription testID="cashier-sheet-description">
      {[description, ageText(t, signedInAt, now)].filter(Boolean).join(t('common.detail_separator'))}
    </DialogDescription>
  );
}

/**
 * The cashier's sheet on the right edge: the header, "Your sales today", the drawer door, the awaiting-store and payment hold
 * notices, "Hand the till to", the Store and Register rows and Sign out (v2 parity S9a-S9d). The app
 * mounts it while open, as `SwitchConfirm` and `MovementSheet` are mounted. Port provenance: WCPOS v2 monorepo
 * `main` ec022c989 `packages/core/src/screens/main/pos/cart/user-sheet.tsx` (:632 the container, :654-676 the
 * header, :680-687 the sales row, :688-691 the drawer door from :120-165 and :180-229, :693-723 the notices and "Hand the
 * till to" from :231-289, :724-753 the Store and Register rows with `StoreRow` from :436-475, :800-821 Sign out), with its English copy (`core.json` `register.*`).
 * Words come from the components catalogue (`cashier_sheet.*`). Not here: v2's in-sheet store and register panes (the app opens its own picker). The app's foot slot replaces the Woo footer.
 */
export function CashierSheet({ cashier, description, signedInAt, salesToday, onSignOut, signOutDisabled = false, onOpenChange, drawer, handTo, paying = false, awaitingStore = 0, awaitingStoreDescription, store, register, foot, showClose = false, showHeaderClose = true }: CashierSheetProps) {
  const t = useT();
  const formatMoney = useFormatMoney();
  return (
    <Dialog open onOpenChange={onOpenChange}>
      {/* v2's dialog surface is bg-card (dialog/index.tsx:221). */}
      {/* This sheet sets its own 16 px insets so the foot and footer rules span the full width as in v2, leaving the shared sheet's p-6 alone. */}
      <DialogContent side="right" testID="cashier-sheet" className="flex-col gap-0 overflow-hidden bg-card p-0">
        <DialogHeader className={cn('relative flex-row items-center gap-3 py-3 pl-4', showHeaderClose ? 'pr-14' : 'pr-4')}>
          {/* As with customer avatars, the name follows the avatar. */}
          <Avatar size="xs" tone="primary" testID="cashier-sheet-avatar" aria-hidden src={cashier.avatar} alt={cashier.name} fallback={avatarInitials(cashier.name)} />
          <View className="min-w-0 flex-1 gap-1">
            <DialogTitle numberOfLines={1}>{cashier.name}</DialogTitle>
            {signedInAt === undefined
              ? !!description && <DialogDescription testID="cashier-sheet-description">{description}</DialogDescription>
              : <HeaderLine description={description} signedInAt={signedInAt} />}
          </View>
          {/* v2's h-ctl gives the control a 44 px touch target in the sheet's corner, as v2. */}
          {showHeaderClose && <DialogClose asChild><IconButton variant="ghost" size="sm" className="absolute right-1 top-1 h-11 w-11" testID="cashier-sheet-x" accessibilityLabel={t('common.close')}><XIcon size={18} /></IconButton></DialogClose>}
        </DialogHeader>
        <ScrollView testID="cashier-sheet-body" className="flex-1" contentContainerClassName="px-4">
          {salesToday && (
            <View testID="cashier-sheet-sales-today" className="flex-row items-center justify-between px-3 py-2.5">
              <View>
                <Text className="text-sm text-muted-foreground">{t('cashier_sheet.your_sales_today')}</Text>
                {typeof salesToday.salesCount === 'number' && <Text testID="cashier-sheet-sales-count" className="text-sm text-muted-foreground">{t('cashier_sheet.sales', { count: salesToday.salesCount })}</Text>}
              </View>
              <Text className="text-xl font-bold tabular-nums">
                {formatMoney({ amount: salesToday.amountMinor, currency: salesToday.currency })}
              </Text>
            </View>
          )}
          {drawer && <DrawerDoor drawer={drawer} />}
          {awaitingStore > 0 && <Notice tone="warning" testID="cashier-sheet-awaiting-store" className="mt-2"
            title={t('cashier_sheet.awaiting_store', { count: awaitingStore })}>
            <Text testID="cashier-sheet-awaiting-store-description" className="text-muted-foreground">{awaitingStoreDescription || t('cashier_sheet.sent_when_online')}</Text>
          </Notice>}
          {paying && <Notice tone="info" testID="cashier-sheet-hold" className="mt-2" title={t('cashier_sheet.finish_payment_first')} />}
          {handTo && (handTo.cashiers.length > 0 || handTo.onAnotherAccount) && <HandTo handTo={handTo} paying={paying} />}
          {(store || register) && <View testID="cashier-sheet-places" className="mt-2">
            {store && <PlaceRow id="store" label={t('cashier_sheet.store')} place={store} paying={paying} />}
            {register && <PlaceRow id="register" label={t('cashier_sheet.register')} place={register} paying={paying} />}
          </View>}
        </ScrollView>
        {foot != null && foot !== false && <View testID="cashier-sheet-foot" className="flex-row flex-wrap items-center gap-4 border-t border-border px-4 py-3">{foot}</View>}
        <DialogFooter bordered className="gap-2 px-4 pb-4">
          <Button variant="outline-destructive" className="h-11 sm:mr-auto" testID="cashier-sheet-sign-out" disabled={signOutDisabled} onPress={onSignOut}>
            <Text>{t('cashier_sheet.sign_out')}</Text>
          </Button>
          {showClose && <Button variant="outline" className="h-11" testID="cashier-sheet-close" onPress={() => onOpenChange(false)}><Text>{t('common.close')}</Text></Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** v2's `PropertyRow` key · value · verb line (property-row/index.tsx) for the Store and Register rows (user-sheet.tsx:436-475, :724-753). */
function PlaceRow({ id, label, place, paying }: { id: 'store' | 'register'; label: string; place: CashierSheetPlace; paying: boolean }) {
  const t = useT();
  const phone = useIsPhone();
  const held = !!place.heldReason && !paying && <Text testID={`cashier-sheet-${id}-held`} className="text-sm text-muted-foreground">{place.heldReason}</Text>;
  return (
    <View testID={`cashier-sheet-${id}`} className="py-2">
      <View className={phone ? 'flex-col gap-1' : 'min-h-11 flex-row items-center gap-3'}>
        <Text className={cn(!phone && 'w-32 shrink-0', 'text-sm text-muted-foreground')}>{label}</Text>
        {phone && place.onSwitch && held}
        <Text className={phone ? undefined : 'min-w-0 flex-1'} numberOfLines={phone ? undefined : 1}>{place.name}</Text>
        {place.onSwitch && <Button variant="link" size="sm" className={phone ? 'self-start px-0' : undefined} testID={`cashier-sheet-${id}-switch`} disabled={!!place.disabled || paying || !!place.heldReason} onPress={place.onSwitch}>
          <Text>{t('cashier_sheet.switch')}</Text>
        </Button>}
      </View>
      {!phone && held}
    </View>
  );
}

/** v2's "Hand the till to" (user-sheet.tsx:701-723) with `UserRows` and `CashierRow` (:246-322), from the app's list. */
function HandTo({ handTo, paying }: { handTo: CashierSheetHandTo; paying: boolean }) {
  const t = useT();
  const disabled = !!handTo.disabled || paying || !!handTo.counting;
  return (
    <View testID="cashier-sheet-hand-to">
      <View className="mt-2 flex-row items-center justify-between border-b border-border px-3 py-2">
        <Text className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('cashier_sheet.hand_till_to')}</Text>
        {handTo.counting && !paying && <Text testID="cashier-sheet-count-hold" className="text-sm font-medium">{t('cashier_sheet.finish_count_first')}</Text>}
      </View>
      {handTo.cashiers.map(({ id, name, avatar, openCarts = 0 }) => (
        <Pressable key={id} testID={`cashier-sheet-hand-to-${id}`} accessibilityRole="button" disabled={disabled} onPress={() => handTo.onHandTo(id)} className="min-h-11 flex-row items-center gap-2 px-2.5 py-1.5">
          {({ pressed }) => <>
            {/* v2's md (36 px) on the primary disc. */}
            <Avatar size="md" tone="primary" className="h-9 w-9" testID={`cashier-sheet-hand-to-${id}-avatar`} aria-hidden src={avatar} alt={name} fallback={avatarInitials(name)} />
            <View className="min-w-0 flex-1">
              <Text numberOfLines={1}>{name}</Text>
              {openCarts > 0 && <Text testID={`cashier-sheet-open-carts-${id}`} className="text-sm text-muted-foreground">{t('cashier_sheet.open_carts', { count: openCarts })}</Text>}
            </View>
            <PressVeil pressed={pressed} />
          </>}
        </Pressable>
      ))}
      {handTo.onAnotherAccount && <Pressable testID="cashier-sheet-another-account" accessibilityRole="button" disabled={disabled} onPress={() => handTo.onAnotherAccount?.()} className="min-h-11 flex-row items-center gap-2 px-2.5 py-2.5">
        {({ pressed }) => <><PlusIcon size={18} className="text-muted-foreground" /><Text>{t('cashier_sheet.another_account')}</Text><PressVeil pressed={pressed} /></>}
      </Pressable>}
    </View>
  );
}

/** v2 `DrawerDoor` (user-sheet.tsx:180-229) with `useDrawerFigure`'s lines (:120-165), from the app's figures. */
function DrawerDoor({ drawer }: { drawer: CashierSheetDrawer }) {
  const t = useT();
  const formatMoney = useFormatMoney();
  const open = drawer.state !== 'closed';
  const f = open ? drawer.figure : undefined;
  const amount = drawer.state === 'closed' ? t('cashier_sheet.register_closed', { closure: drawer.lastClosure ?? '—' })
    : !f || f.kind === 'pending' ? '—'
    : f.kind === 'blind' ? t('cashier_sheet.sales', { count: f.salesCount })
    : formatMoney({ amount: f.amountMinor, currency: f.currency });
  const verbs = drawer.state === 'counting' ? t('cashier_sheet.counting_since', { time: drawer.countingSince ?? '—' })
    : open ? t('cashier_sheet.verbs_open') : t('cashier_sheet.verbs_closed');
  const opened = drawer.state === 'closed' ? '' : drawer.opener ? t('cashier_sheet.opened_at_by', { time: drawer.openedAt }) : t('cashier_sheet.opened_at', { time: drawer.openedAt });
  const openerLine = drawer.state !== 'closed' && drawer.registerName ? t('cashier_sheet.register_opened', { register: drawer.registerName, opened }) : opened;
  return (
    <Pressable testID="cashier-sheet-drawer" accessibilityRole="button" disabled={drawer.disabled} onPress={drawer.onOpen} className="rounded-lg border border-border">
      {({ pressed }) => <>
        <View className="flex-row items-center gap-3 px-3 py-2.5">
          <ToneDisc tone="muted" icon={CashRegisterIcon} size="sm" />
          <View className="min-w-0 flex-1">
            <Text className="text-sm text-muted-foreground">{t('cashier_sheet.in_the_drawer')}</Text>
            {open && <View className="flex-row items-center gap-1">
              <Text testID="cashier-sheet-drawer-opener" className="text-sm text-muted-foreground">{f?.kind === 'pending' ? t('cashier_sheet.figures_pending')
                : openerLine}</Text>
              {f?.kind !== 'pending' && drawer.opener && <Avatar size="sm" tone="primary" src={drawer.opener.avatar} alt={drawer.opener.name} fallback={avatarInitials(drawer.opener.name)} />}
            </View>}
          </View>
          <Text testID="cashier-sheet-drawer-figure" className={f ? 'text-xl font-bold tabular-nums' : undefined}>{amount}</Text>
        </View>
        <View testID="cashier-sheet-drawer-verbs" className="flex-row items-center justify-between border-t border-border px-3 py-2">
          <Text className="text-primary">{verbs}</Text>
          <View className="text-primary"><ChevronRightIcon size={18} className="text-primary" /></View>
        </View>
        <PressVeil pressed={pressed} className="rounded-lg" />
      </>}
    </Pressable>
  );
}
