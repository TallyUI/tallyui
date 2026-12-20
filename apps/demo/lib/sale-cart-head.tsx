// v2's cart head (cart-header.tsx): the Customer row with the + add menu and the cart settings sliders,
// and the address, add and cart settings dialogs they open. Shared by the phone and wide sale demos.
// The add and Cart Settings dialogs dock left, opposite the cart, as v2's usePanelSide('cart') (fee.jpg).
import { useState, type JSX } from 'react';
import { ScrollView, View } from 'react-native';
import {
  CartColumnsForm, ChargeForm, CustomerDropdown, Dialog, DialogContent, DialogHeader, DialogTitle, DiscountForm,
  type AddressEditorValue, type CartColumnSettings,
} from '@tallyui/components';
import type { Customer } from '@tallyui/core';
import type { useSale } from '@tallyui/pos';
import { CartAddMenu, CartAddressDialog, CartSettingsButton, type CartAddRow } from './cart-head-controls';

const customers: Customer[] = [
  ['alice', 'Alice Martin'], ['sam', 'Sam Lee'], ['priya', 'Priya Shah-Ramaswamy Venkataraman-Krishnamurthy'],
].map(([id, name]) => ({ id, name, email: `${id}@example.com` }));
const search = (query: string) => Promise.resolve(customers.filter((customer) =>
  `${customer.name} ${customer.email}`.toLowerCase().includes(query.trim().toLowerCase())));
const browse = () => Promise.resolve(customers);

export function useSaleCartHead(props: {
  sale: ReturnType<typeof useSale>;
  testIDPrefix: string;
  columns: CartColumnSettings;
  onColumnsChange: (next: CartColumnSettings) => void;
}): { row: JSX.Element; dialogs: JSX.Element } {
  const { sale, testIDPrefix, columns, onColumnsChange } = props;
  const [editing, setEditing] = useState(false);
  const [opened, setOpened] = useState(0);
  const [draft, setDraft] = useState<AddressEditorValue>({});
  const [refused, setRefused] = useState(false);
  const [adding, setAdding] = useState<CartAddRow | null>(null);
  const [addLabel, setAddLabel] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { billing } = sale.addresses;
  const hasAddress = !!(billing?.address1 || billing?.city || billing?.postcode);
  const open = () => { setDraft({ ...sale.addresses }); setRefused(false); setOpened((n) => n + 1); setEditing(true); };
  const done = () => {
    if (sale.setAddresses(draft.billing, draft.shipping)) setEditing(false);
    else setRefused(true);
  };
  const chargeKind = adding === 'misc' ? 'custom' : adding === 'fee' || adding === 'shipping' ? adding : null;
  const customer = sale.order.customer;
  const selected = customer ? customers.find((row) => row.id === customer.id) ?? null : null;
  return {
    row: (
      <View testID={`${testIDPrefix}-customer-row`} className="flex-row items-center gap-2 border-b border-border bg-card px-2 py-1.5">
        <View className="min-w-0 flex-1 flex-row items-center">
          <CustomerDropdown search={search} browse={browse} selected={selected} addresses={sale.addresses} online
            onSelect={(picked) => sale.setCustomer(picked ? { id: picked.id, name: picked.name, email: picked.email } : null)}
            onEditAddress={open} hasAddress={hasAddress} />
        </View>
        <View className="shrink-0 flex-row items-center">
          <CartAddMenu testIDPrefix={testIDPrefix} customerAddDisabled onPick={(row, label) => { setAdding(row); setAddLabel(label); }} />
          <CartSettingsButton testID={`${testIDPrefix}-cart-settings`} onPress={() => setSettingsOpen(true)} />
        </View>
      </View>
    ),
    dialogs: (
      <>
        <CartAddressDialog open={editing} onOpenChange={setEditing} editorKey={opened} value={draft} onChange={setDraft}
          onDone={done} error={refused && sale.error ? sale.error : undefined} errorTestID={`${testIDPrefix}-address-error`} />
        <Dialog open={adding !== null && adding !== 'customer'} onOpenChange={(o) => { if (!o) setAdding(null); }}>
          <DialogContent testID={`${testIDPrefix}-add-dialog`} side="left" showClose className="bg-card">
            <DialogHeader><DialogTitle>{addLabel}</DialogTitle></DialogHeader>
            {chargeKind ? <ChargeForm layout="dialog" kind={chargeKind} currency={sale.order.currency}
              lineTax={sale.capabilities?.lineTax} allowPercent={chargeKind === 'fee'} pricesIncludeTax={sale.order.pricesIncludeTax}
              onApply={({ kind, name, amountMinor, taxStatus, taxClass, amountIncludesTax, percent, methodId, virtual, downloadable }) => {
                const result = kind === 'custom' ? sale.addCustomLine({ name, priceMinor: amountMinor, taxStatus, taxClass,
                  ...(virtual ? { virtual: true } : {}), ...(downloadable ? { downloadable: true } : {}) })
                  : kind === 'fee' ? sale.addFee({ name, amountMinor, taxStatus, taxClass, amountIncludesTax, percent })
                    : sale.addShipping({ name, amountMinor, taxStatus, taxClass, amountIncludesTax, ...(methodId ? { methodId } : {}) });
                if (typeof result === 'string') return result;
                setAdding(null);
                return null;
              }} onClose={() => setAdding(null)} /> : adding === 'discount' ? (
              <DiscountForm layout="dialog" currency={sale.order.currency} onApply={(discount) => {
                const refused = sale.applyDiscount(null, discount);
                if (refused === null) setAdding(null);
                return refused;
              }} onClose={() => setAdding(null)} />
            ) : null}
          </DialogContent>
        </Dialog>
        <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
          <DialogContent testID={`${testIDPrefix}-cart-settings-dialog`} side="left" showClose className="bg-card">
            <DialogHeader><DialogTitle>Cart Settings</DialogTitle></DialogHeader>
            <ScrollView className="flex-1">
              <CartColumnsForm value={columns} onChange={onColumnsChange} showReset />
            </ScrollView>
          </DialogContent>
        </Dialog>
      </>
    ),
  };
}
