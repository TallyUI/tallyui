// v2's cart head controls (cart-header.tsx, add-cart-items-menu.tsx and customer.tsx's address dialog),
// shared by the CustomerDropdown demo and the phone sale.
import type { JSX } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import {
  AddressEditor, BoxIcon, Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, FileInvoiceIcon,
  FiltersIcon, IconButton, PlusIcon, TagIcon, Text, TruckIcon, UserPlusIcon, useT, type AddressEditorValue,
} from '@tallyui/components';

export type CartAddRow = 'customer' | 'misc' | 'fee' | 'discount' | 'shipping';

/** v2's "+" (add-cart-items-menu.tsx): the trigger and its five rows. */
export function CartAddMenu(props: {
  testIDPrefix: string; customerAddDisabled?: boolean; onPick: (row: CartAddRow, label: string) => void;
}): JSX.Element {
  const { testIDPrefix, customerAddDisabled, onPick } = props;
  const t = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton variant="ghost" className="h-11 w-11" testID={`${testIDPrefix}-add`}
          accessibilityLabel={t('pos_cart.add_menu')}>
          <View className="text-muted-foreground"><PlusIcon size={18} strokeWidth={1.5} className="text-muted-foreground" /></View>
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" testID={`${testIDPrefix}-add-menu`}>
        {/* TallyUI has no Pro tier, so the row is live by default. With ?customerAdd=off a host that cannot create customers shows it greyed out and disabled, as v2 does for a cashier without permission. */}
        <DropdownMenuItem testID={`${testIDPrefix}-menu-customer`} disabled={customerAddDisabled}
          onPress={() => onPick('customer', t('common.add_new_customer'))}>
          <UserPlusIcon size={18} /><Text>{t('common.add_new_customer')}</Text>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem testID={`${testIDPrefix}-menu-misc`} onPress={() => onPick('misc', t('pos_cart.add_miscellaneous_product'))}>
          <BoxIcon size={18} /><Text>{t('pos_cart.add_miscellaneous_product')}</Text>
        </DropdownMenuItem>
        <DropdownMenuItem testID={`${testIDPrefix}-menu-fee`} onPress={() => onPick('fee', t('pos_cart.add_fee'))}>
          <FileInvoiceIcon size={18} /><Text>{t('pos_cart.add_fee')}</Text>
        </DropdownMenuItem>
        <DropdownMenuItem testID={`${testIDPrefix}-menu-discount`} onPress={() => onPick('discount', t('pos_cart.add_discount'))}>
          <TagIcon size={18} /><Text>{t('pos_cart.add_discount')}</Text>
        </DropdownMenuItem>
        <DropdownMenuItem testID={`${testIDPrefix}-menu-shipping`} onPress={() => onPick('shipping', t('pos_cart.add_shipping'))}>
          <TruckIcon size={18} /><Text>{t('pos_cart.add_shipping')}</Text>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** v2's sliders button (UISettingsDialog's trigger). */
export function CartSettingsButton({ testID, onPress }: { testID: string; onPress: () => void }): JSX.Element {
  return (
    <IconButton variant="ghost" className="h-11 w-11" testID={testID}
      accessibilityLabel="Cart settings" onPress={onPress}>
      <View className="text-muted-foreground"><FiltersIcon size={18} strokeWidth={1.5} className="text-muted-foreground" /></View>
    </IconButton>
  );
}

/** A small country list for the editor: GB and AU take free-text states, US picks from three. */
const countries = [{ value: 'GB', label: 'United Kingdom' }, { value: 'US', label: 'United States' }, { value: 'AU', label: 'Australia' }];
const US_STATES = [{ value: 'CA', label: 'California' }, { value: 'NY', label: 'New York' }, { value: 'TX', label: 'Texas' }];
const statesFor = (country: string) => (country === 'US' ? US_STATES : undefined);

/** v2's edit-cart-customer dialog: the AddressEditor scrolls, the footer stays. */
export function CartAddressDialog(props: {
  open: boolean; onOpenChange: (open: boolean) => void; editorKey: string | number;
  value: AddressEditorValue; onChange: (next: AddressEditorValue) => void; onDone: () => void;
  disabledReason?: string; error?: string; errorTestID?: string;
}): JSX.Element {
  const { open, onOpenChange, editorKey, value, onChange, onDone, disabledReason, error, errorTestID } = props;
  const t = useT();
  const { height } = useWindowDimensions();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent testID="address-editor-dialog" className="flex-col overflow-hidden" style={{ maxHeight: Math.max(280, height - 64) }}>
        <DialogHeader><DialogTitle>{t('pos_cart.edit_customer_address')}</DialogTitle></DialogHeader>
        <ScrollView className="flex-1" testID="address-editor-body">
          {error ? <Text testID={errorTestID} role="alert" className="mb-3 text-destructive">{error}</Text> : null}
          {/* A new key reads shipping's link to billing again. */}
          <AddressEditor key={editorKey} value={value} onChange={onChange} countries={countries} statesFor={statesFor}
            defaultCountry="GB" disabledReason={disabledReason} />
        </ScrollView>
        <DialogFooter bordered className="flex-row items-center justify-between gap-2">
          <Text className="flex-1 text-sm text-muted-foreground">{t('pos_cart.changes_save_to_order')}</Text>
          <Button testID="address-editor-done" className="h-11" onPress={onDone}><Text>Done</Text></Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
