// Port of WCPOS v2 (monorepo main) pos/cart/customer.tsx and components/customer-select.tsx (CustomerSearch, CustomerList,
// CustomerSelectItem): the cart header's customer chip and its search dropdown; MIT, WCPOS.
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import type { Customer } from '@tallyui/core';
import { Popover } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { clearReasonDisabled, reasonDisabledProps } from '../lib/reason-disabled';
import { useShortcutBlock } from '../shell/shortcuts';
import { Avatar, avatarInitials, Input, UserIcon } from '../ui';
import { MapPinIcon } from '../ui/icon/map-pin-icon';
import { Text as UiText } from '../ui/text';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import type { AddressEditorValue } from './address-editor';
import { addressName } from './address-name';
import { customerErrorText } from './customer-picker';
import { nearListEnd, useCustomerPages } from './use-customer-pages';

/** line-popover.tsx's focus targets: here the search field and the rows. */
const FOCUSABLE = 'button, [href], input, [tabindex]:not([tabindex="-1"])';
const row = 'min-h-11 flex-row gap-2 rounded-md px-2 py-1.5 web:hover:bg-primary/10 web:focus:bg-primary/10';
// zIndex 50 matches the Content's z-50 and a Dialog's fixed z-50 layer, as the menus' overlay (dropdown-menu): without it the
// overlay stacks under an open Dialog, which then takes the press.
const overlayStyle = [StyleSheet.absoluteFill, { zIndex: 50 }];

export interface CustomerDropdownProps {
  /** The connector's searchCustomers, bound to its context by the app. `page` (1-based) asks for the next 50 when the cashier reaches the end of the list; absent means the first page. */
  search: (query: string, page?: number) => Promise<Customer[]>;
  /** The first customers to list for an empty query (v2's customer browse, e.g. the first 50 by last name). Absent: an empty query lists Guest alone. `page` (1-based) asks for the next 50 when the cashier reaches the end of the list; absent means the first page. */
  browse?: (page?: number) => Promise<Customer[]>;
  selected: Customer | null;
  /** The sale's addresses. The chip names the person on them as v2's cart chip does, for a Guest and a selected customer alike: billing's first and last name, else shipping's, with their initials. With no name there, a selected customer's own name; a Guest's billing email beside the Guest glyph; else Guest. */
  addresses?: AddressEditorValue;
  /** A customer, or null for Guest. */
  onSelect: (customer: Customer | null) => void;
  /** Called for errors the dropdown can't explain to the cashier, including `ConnectorUnauthorizedError`: sign in again only when its `code` is `'unauthorized'` (401). `'forbidden'` (403) means signed in but not allowed; never sign out for it. */
  onError?: (error: unknown) => void;
  /** false disables search; Guest stays selectable. */
  online: boolean;
  /** Debounce before a search, ms. Default 250. */
  debounceMs?: number;
  className?: string;
  /** testID of the chip. Default `customer-dropdown-chip`. */
  testID?: string;
  /** Opens the app's editor for the sale's addresses (v2's split pin beside the chip). Absent: no pin. */
  onEditAddress?: () => void;
  /** Default `false`; false greys the pin until the sale's billing has an address, as in v2. With `disabledReason`, pass true
   * whenever the sale holds any address (billing or shipping), so the pin still reaches Remove. */
  hasAddress?: boolean;
  /** Why the sale's address cannot be added or edited now (as AddressEditor's). With an address present (`hasAddress`), the pin
   * stays enabled so the cashier can reach Remove; it carries the reason as tooltip and hint. With no address it is disabled. */
  disabledReason?: string;
}

/** v2's GuestAvatar: the Guest is not a person, so a neutral glyph on a muted circle, never initials. The chip and the dropdown row use xs. */
export function GuestGlyph({ size }: { size?: 'xs' | 'md' } = {}) {
  return <View className={cn(size === 'xs' ? 'h-5 w-5' : size === 'md' ? 'h-10 w-10' : 'h-6 w-6', 'shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground')}>
    <UserIcon size={size === 'xs' ? 12 : size === 'md' ? 20 : 14} className="text-muted-foreground" />
  </View>;
}

/** v2's cart-header customer chip (the sale's customer, or Guest); it opens a search panel anchored under it, Guest first. */
export function CustomerDropdown({ search, browse, selected, addresses, onSelect, onError, online, debounceMs = 250, className, testID = 'customer-dropdown-chip', onEditAddress, hasAddress = false, disabledReason }: CustomerDropdownProps) {
  const [open, setOpen] = useState(false);
  const hintId = useId();
  const reason = disabledReason || undefined;
  // #1545 ruling (a): a picker silences chords while open
  useShortcutBlock(open);
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const t = useT();
  const pages = useCustomerPages({ search, browse, query, online, debounceMs, active: open, describe: (error) => customerErrorText(error, t), onError });
  const { customers, error } = pages;
  const chip = useRef<View>(null);
  const personName = addressName(addresses?.billing) || addressName(addresses?.shipping) || selected?.name || undefined;
  const name = personName ?? (addresses?.billing?.email?.trim() || t('common.guest'));
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (nearListEnd(event)) void pages.more();
  };

  // Each open starts, and each close leaves, an empty query with no results.
  const openChange = (next: boolean) => { setQuery(''); setSearchFocused(false); pages.clear(); setOpen(next); };
  const pick = (customer: Customer | null) => { openChange(false); onSelect(customer); };
  const split = onEditAddress !== undefined && !open;

  // The products column's filter pill, as in v2; lit while open like a pill that is on. With onEditAddress and closed it is
  // the left cell of v2's split chip, the pill frame on the wrapper below.
  const trigger = <Popover.Trigger ref={chip} testID={testID} accessibilityLabel={t('customer_dropdown.chip_label', { name })}
    className={split ? 'min-w-0 shrink flex-row items-center gap-1.5 rounded-l-full px-3 web:hover:bg-accent'
      : cn('min-h-11 min-w-0 shrink flex-row items-center gap-1.5 rounded-full border border-border px-3', open ? 'border-selected bg-selected' : 'bg-card')}>
    {open ? <><View className="text-muted-foreground"><UserIcon size={16} className="text-muted-foreground" /></View><Text className="text-foreground">{t('customer_dropdown.select_customer')}</Text></>
      : <>{personName !== undefined ? <Avatar tone="primary" size="xs" className="shrink-0" fallback={avatarInitials(personName)} aria-hidden /> : <GuestGlyph size="xs" />}
        <Text numberOfLines={1} className="min-w-0 shrink text-foreground">{name}</Text></>}
  </Popover.Trigger>;
  // With a reason and no address there is nothing to edit or remove, so the pin is disabled; with an address it opens the
  // editor, where Remove stays reachable.
  const pinOff = !!reason && !hasAddress;
  const pin = <Pressable role="button" accessibilityLabel={t('pos_cart.edit_customer_address')} testID="customer-dropdown-address" onPress={pinOff ? undefined : onEditAddress}
    {...(pinOff ? reasonDisabledProps(reason, hintId) : { ref: clearReasonDisabled, accessibilityHint: reason, 'aria-describedby': reason ? hintId : undefined })}
    className={cn('min-w-11 shrink-0 items-center justify-center rounded-r-full border-l border-border web:hover:bg-accent', pinOff && 'opacity-50 web:hover:bg-transparent')}>
    <View className={hasAddress ? 'text-foreground' : 'text-muted-foreground'}><MapPinIcon size={16} className={hasAddress ? 'text-foreground' : 'text-muted-foreground'} /></View>
  </Pressable>;

  // The root shrinks in a row so the name truncates instead of running under adjacent controls.
  return <View className={cn('min-w-0 shrink flex-row items-center gap-2', className)}>
    <Text className="shrink-0 text-muted-foreground">{t('customer_dropdown.customer')}</Text>
    <Popover.Root open={open} onOpenChange={openChange}>
      {/* The wrapper stays while open (no frame, no pin) so the trigger is not remounted and focus can return to it on close. */}
      {onEditAddress ? <View className={cn('min-w-0 shrink flex-row', split && 'min-h-11 items-stretch rounded-full border border-border bg-card')}>
        {trigger}
        {split && (reason ? <Tooltip><TooltipTrigger asChild>{pin}</TooltipTrigger><TooltipContent><UiText>{reason}</UiText></TooltipContent></Tooltip> : pin)}
        {/* RN-web drops accessibilityHint; aria-describedby carries it on web. */}
        {split && reason ? <Text id={hintId} className="hidden">{reason}</Text> : null}
      </View> : trigger}
      <Popover.Portal>
        {/* Hidden from keyboard and screen readers as the menu overlays (#2178): RN-web drops accessibilityElementsHidden, so aria-hidden; focusable={false} for Android. */}
        <Popover.Overlay testID="customer-dropdown-overlay" style={overlayStyle}
          tabIndex={-1} focusable={false} accessible={false} importantForAccessibility="no" aria-hidden accessibilityElementsHidden />
        {/* v2 centres the panel under the chip (ComboboxContent sets no align). Collision handling keeps it on screen. */}
        <Popover.Content testID="customer-dropdown" align="center" sideOffset={4} className="z-50 w-80 rounded-lg border border-border bg-popover p-2 outline-none">
          <Panel chip={chip} onClose={() => openChange(false)}>
            {/* v2's dropdown field uses one 2 px primary border as in SearchInput (SEARCH-CLEAR-X) instead of the shared Input's offset ring. */}
            <Input className={cn('mb-2 h-[46px]', searchFocused ? 'border-2 border-primary px-[11px] ring-0 ring-offset-0' : 'border border-input px-3')}>
              <Input.Field accessibilityLabel={t('common.search_customers_label')} placeholder={t('common.search_customers')} testID="customer-dropdown-search"
                value={query} onChangeText={setQuery} editable={online} onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)} />
            </Input>
            {!online && <Text className="text-sm text-muted-foreground">{t('customer_dropdown.offline')}</Text>}
            {error && <Text accessibilityRole="alert" className="text-sm text-destructive">{error}</Text>}
            {/* Guest first, always: v2's cart dropdown prepends it, so a search with no matches shows Guest alone. */}
            <ScrollView className="max-h-60" testID="customer-dropdown-list" onScroll={onScroll} scrollEventThrottle={16}>
              <Pressable role="option" aria-selected={selected === null} testID="customer-dropdown-option-guest" accessibilityLabel={t('common.guest')} onPress={() => pick(null)} className={cn(row, 'items-center')}>
                <GuestGlyph size="xs" />
                <Text className="text-foreground">{t('common.guest')}</Text>
              </Pressable>
              {customers.map((customer) => <Pressable key={customer.id} role="option" aria-selected={selected?.id === customer.id} testID={`customer-dropdown-option-${customer.id}`}
                accessibilityLabel={customer.email ? t('customer_dropdown.option_label', { name: customer.name, email: customer.email }) : customer.name} onPress={() => pick(customer)} className={cn(row, 'items-start')}>
                <Avatar tone="primary" size="xs" className="mt-0.5 shrink-0" fallback={avatarInitials(customer.name)} aria-hidden />
                <View className="flex-1"><Text className="text-foreground">{customer.name}</Text>
                  {customer.email ? <Text className="text-sm text-muted-foreground">{customer.email}</Text> : null}</View>
              </Pressable>)}
            </ScrollView>
          </Panel>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </View>;
}

/** Web: focus goes to the search field, and back to the chip on close; arrows move between the field and the rows, wrapping
 * (v2's use-arrow-key-navigation, scoped to the panel); Escape closes; Space picks a focused row (Enter is react-native-web's own press). */
function Panel({ chip, onClose, children }: { chip: RefObject<View | null>; onClose: () => void; children: ReactNode }) {
  const panel = useRef<View>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const node = panel.current as unknown as HTMLElement | null;
    const trigger = chip.current as unknown as HTMLElement | null;
    node?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      const items = Array.from(node?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
      const at = items.indexOf(document.activeElement as HTMLElement);
      if (event.key === 'Escape') closeRef.current();
      else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && items.length) {
        event.preventDefault();
        items[at < 0 ? 0 : (at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
      } else if (event.key === ' ' && items[at]?.getAttribute('role') === 'option') {
        event.preventDefault();
        items[at].click();
      }
    };
    // Capture phase: react-native-web's TextInput stops keydown propagation (TextInput/index.js, "see #612"), so a bubble listener never hears the field.
    document.addEventListener('keydown', onKeyDown, true);
    return () => { document.removeEventListener('keydown', onKeyDown, true); trigger?.focus?.(); };
  }, [chip]);
  return <View ref={panel}>{children}</View>;
}
