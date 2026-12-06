import { useEffect, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';
import { ProductEditPricesChangedError, resolvePrice, useFormatMoney, useMoneyFormat,
  type Money, type ProductEditField, type ProductEditSnapshot, type ProductTraits, type TraitContext } from '@tallyui/core';
import type { ProductEditController, ProductEditNotice } from '@tallyui/pos';
import { moneyInputText } from '../lib/money-input';
import { parsePrice } from '../sale/price-form';
import { HStack, Switch, Text, Toast, ToastClose, ToastDescription, VStack } from '../ui';

type Describe = (field: ProductEditField, snapshot: ProductEditSnapshot) => string | undefined;

export function productEditNoticeText(notice: ProductEditNotice, describe: Describe): string {
  switch (notice.kind) {
    case 'conflict': {
      const value = describe(notice.field, notice.snapshot);
      return value === undefined ? 'The store no longer offers this field. Nothing was saved.'
        : `The store has changed this to ${value}. Nothing was saved.`;
    }
    case 'already': return `The store already has ${describe(notice.field, notice.snapshot) ?? 'this value'}.`;
    case 'refused':
      if (notice.code === 'forbidden') return 'This store does not let you edit products.';
      if (notice.code === 'not_found') return 'This product is no longer in the store.';
      return 'The store refused this value. Nothing was saved.';
    case 'read_failed': return 'Could not read this product from the store.';
    case 'unconfirmed': return notice.error instanceof ProductEditPricesChangedError ? notice.error.message
      : 'The store did not confirm the change. Check it in the store before trying again.';
  }
}

function ProductEditNoticeToast({ notice, describe, dismiss }: {
  notice: ProductEditNotice; describe: Describe; dismiss: () => void;
}) {
  return <Toast testID="product-edit-notice" variant={notice.kind === 'already' ? 'default' : 'destructive'}>
    <ToastDescription>{productEditNoticeText(notice, describe)}</ToastDescription>
    <ToastClose accessibilityRole="button" accessibilityLabel="Dismiss" onPress={dismiss} />
  </Toast>;
}

interface CellProps { doc: unknown; edit: ProductEditController; traits: ProductTraits }

/** The snapshot's basis as a short line, when it differs from the price the table shows; undefined when they agree. A shown price without its own tax flag
 * (the store-level setting applies) never differs on tax. */
function basisHint(price: { currency: string; taxInclusive: boolean }, shown: { currency: string; taxInclusive?: boolean }): string | undefined {
  const currency = price.currency.toUpperCase();
  const currencyDiffers = currency !== shown.currency.toUpperCase();
  const taxDiffers = shown.taxInclusive !== undefined && shown.taxInclusive !== price.taxInclusive;
  const phrase = price.taxInclusive ? 'including tax' : 'before tax';
  if (currencyDiffers) return taxDiffers ? `Price in ${currency}, ${phrase}` : `Price in ${currency}`;
  return taxDiffers ? `Price ${phrase}` : undefined;
}

export function EditablePriceCell({ doc, field, edit, traits, context, currencySymbol = '$' }: CellProps & {
  field: 'basePrice' | 'salePrice'; context?: TraitContext; currencySymbol?: string;
}) {
  const formatMoney = useFormatMoney();
  const format = useMoneyFormat();
  const display = (money: Money) => formatMoney(money) ?? `${currencySymbol}${moneyInputText(money.amount, money.currency, format)}`;
  const resolved = resolvePrice(traits.getPrices(doc, context), context?.currency);
  const pulled = field === 'basePrice' ? resolved?.was ?? resolved?.current : resolved?.was && resolved.current;
  const shown = pulled ?? resolved?.current;
  const target = edit.targetOf(doc);
  const cell = target ? edit.stateOf(target) : null;
  const snapshot = cell?.snapshot;
  const price = snapshot?.[field];
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  useEffect(() => {
    const fresh = snapshot?.[field];
    setText(fresh?.amount == null ? '' : moneyInputText(fresh.amount, fresh.currency, format));
    setError(undefined);
  }, [snapshot, field, format]);

  if (!target || !cell) return <Text>{pulled ? display(pulled) : '—'}</Text>;
  const hint = (cell.phase === 'open' || cell.phase === 'saving') && price && shown ? basisHint(price, shown) : undefined;
  function commit() {
    if (!target || cell?.phase !== 'open' || !price) return;
    const amount = field === 'salePrice' && !text.trim() ? null : parsePrice(text, price.currency, format);
    if (typeof amount === 'string') setError(amount);
    else edit.commit(target, field, amount);
  }
  const describe: Describe = (changed, fresh) => {
    if (changed !== field) return undefined;
    const value = fresh[field];
    if (!value) return undefined;
    return value.amount === null ? 'no sale price' : display({ amount: value.amount, currency: value.currency });
  };
  return <VStack space="none" className="gap-1">
    {cell.phase === 'open' && !price ? <>
      <Text>{pulled ? display(pulled) : '—'}</Text>
      <Text testID="product-edit-locked">Not editable from the till.</Text>
    </> : <><FontTextInput testID={`product-edit-${field}`} accessibilityLabel={field === 'basePrice' ? 'Regular price' : 'Sale price'}
      inputMode="decimal" className="min-w-0 rounded-md border border-border bg-background px-3 py-2 text-right text-foreground"
      value={cell.phase === 'open' || cell.phase === 'saving' ? text : pulled ? moneyInputText(pulled.amount, pulled.currency, format) : ''}
      onFocus={() => edit.open(target, field)} onBlur={commit} onSubmitEditing={commit}
      onChangeText={(next) => { if (cell.phase === 'open') { setText(next); setError(undefined); } }} />
      {hint ? <Text testID="product-edit-basis" className="text-right text-xs text-muted-foreground">{hint}</Text> : null}
    </>}
    {cell.phase === 'reading' || cell.phase === 'saving' ? <ActivityIndicator size="small" testID="product-edit-busy" /> : null}
    {error ? <Text testID="product-edit-error">{error}</Text> : null}
    {cell.notice?.field === field ? <ProductEditNoticeToast notice={cell.notice} describe={describe} dismiss={() => edit.dismiss(target)} /> : null}
  </VStack>;
}

export function EditableStockCell({ doc, edit, traits }: CellProps) {
  const quantity = traits.getStock(doc).quantity;
  const target = edit.targetOf(doc);
  const cell = target ? edit.stateOf(target) : null;
  const snapshot = cell?.snapshot;
  const stock = snapshot?.stockOnHand;
  const manage = snapshot?.manageStock?.value;
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  useEffect(() => {
    setText(String(snapshot?.stockOnHand?.quantity ?? ''));
    setError(undefined);
  }, [snapshot]);

  function commit() {
    if (!target || cell?.phase !== 'open' || !stock) return;
    if (text.trim() === '' && stock.quantity === null) return;
    if (!/^-?\d+$/.test(text.trim())) setError('Enter a whole number.');
    else edit.commit(target, 'stockOnHand', Number(text.trim()));
  }
  const describe: Describe = (field, fresh) => {
    if (field === 'stockOnHand' && fresh.stockOnHand) return String(fresh.stockOnHand.quantity ?? 'no count');
    if (field === 'manageStock' && fresh.manageStock) return fresh.manageStock.value === 'inherit'
      ? "the parent's setting" : `stock management ${fresh.manageStock.value}`;
    return undefined;
  };
  const locked = cell?.phase === 'open' && !stock;
  const showSnapshot = cell?.phase === 'open' || cell?.phase === 'saving';
  const toggles = cell?.phase === 'open' && !!manage;
  const reads = target !== null && cell?.phase === 'idle';
  function readManage() {
    if (target && cell?.phase === 'idle') edit.open(target, 'manageStock');
  }
  return <VStack space="none" className="gap-1">
    {!target || locked ? <Text testID="product-stock-quantity">{quantity === undefined ? '—' : String(quantity)}</Text>
      : <FontTextInput testID="product-edit-stockOnHand" accessibilityLabel="Stock on hand" inputMode="numeric"
        className="min-w-0 rounded-md border border-border bg-background px-3 py-2 text-foreground"
        value={showSnapshot ? text : String(quantity ?? '')} onFocus={() => edit.open(target, 'stockOnHand')}
        onBlur={commit} onSubmitEditing={commit}
        onChangeText={(next) => { if (cell?.phase === 'open') { setText(next); setError(undefined); } }} />}
    {locked ? <Text testID="product-edit-locked">Not editable from the till.</Text> : null}
    {cell?.phase === 'reading' || cell?.phase === 'saving' ? <ActivityIndicator size="small" testID="product-edit-busy" /> : null}
    {target && error ? <Text testID="product-edit-error">{error}</Text> : null}
    {showSnapshot && stock?.location ? <Text testID="product-edit-location">At {stock.location.name}</Text> : null}
    <HStack space="none" className="items-center gap-1.5">
      <Switch size="sm" disabled={!toggles && !reads} checked={manage === 'on' || ((!manage || manage === 'inherit') && quantity !== undefined)}
        onCheckedChange={(checked) => {
          if (target && toggles) edit.commit(target, 'manageStock', checked ? 'on' : 'off');
          else readManage();
        }}
        testID="product-manage-stock" accessibilityLabel="Manage" />
      <Text className="text-xs text-muted-foreground">Manage</Text>
    </HStack>
    {target && (cell?.notice?.field === 'stockOnHand' || cell?.notice?.field === 'manageStock')
      ? <ProductEditNoticeToast notice={cell.notice} describe={describe} dismiss={() => edit.dismiss(target)} /> : null}
  </VStack>;
}
