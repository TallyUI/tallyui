import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import { PortalHost } from '@tallyui/primitives';
import type { ProductEditCell, ProductEditController } from '@tallyui/pos';
import { CashierSheet } from '../register/cashier-sheet';
import { OrderNoteSheet } from '../sale/order-note-sheet';
import { ReceiptSheet } from '../sale/receipt-sheet';
import { ProductEditSheet } from '../product/product-edit-sheet';
import { renderedClasses } from './fiber';

// RN-web reads jsdom's window as 0 x 0, a phone; these sheets are measured on v2's 1280 x 800 window.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return { ...rn, useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }) };
});

afterEach(cleanup);

const idle: ProductEditCell = { phase: 'idle', snapshot: null, notice: null };
const edit: ProductEditController = { targetOf: () => ({ productId: 'mug' }), stateOf: () => idle, open: vi.fn(), commit: vi.fn(), dismiss: vi.fn() };
const doc = { id: 'mug', title: 'Mug', status: 'published', variants: [] };

const xl = [
  ['receipt', 'receipt-dialog', <ReceiptSheet open onOpenChange={vi.fn()} templates={[]} onPrint={vi.fn()}>{null}</ReceiptSheet>],
  ['Order details (left)', 'order-note-sheet', <OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} side="left" />],
  ['Order details (right)', 'order-note-sheet', <OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} side="right" />],
  ['product edit', 'product-edit-sheet', <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
    <ProductEditSheet doc={doc} edit={edit} traits={medusaProductTraits} open onOpenChange={vi.fn()} />
  </ConnectorProvider>],
] as const;

it.each(xl)('W1 the %s sheet is v2\'s xl panel, 160 spacing units, not the shared 512 px', (_name, testID, sheet) => {
  render(<>{sheet}<PortalHost /></>);
  const classes = renderedClasses(screen.getByTestId(testID));
  expect(classes).toContain('max-w-160');
  expect(classes).not.toContain('max-w-lg');
  expect(classes).toContain('w-full');
});

it('W2 the cashier sheet keeps the shared 512 px', () => {
  render(<><CashierSheet cashier={{ name: 'Sam Lee' }} onSignOut={vi.fn()} onOpenChange={vi.fn()} /><PortalHost /></>);
  const classes = renderedClasses(screen.getByTestId('cashier-sheet'));
  expect(classes).toContain('max-w-lg');
  expect(classes).not.toContain('max-w-160');
});
