import { ConnectorProvider } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BackHandler, Platform } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { CustomerSelect } from '../customer/customer-select';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { createTestConnector, wooCustomerDoc } from './helpers';

const platform = Platform as { OS: string };
const originalOS = platform.OS;

function installFakeBackHandler() {
  platform.OS = 'android';
  const handlers: Array<() => boolean | null | undefined> = [];
  vi.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
    if (!handlers.includes(handler)) handlers.push(handler);
    return {
      remove() {
        const index = handlers.indexOf(handler);
        if (index !== -1) handlers.splice(index, 1);
      },
    };
  });
  vi.spyOn(BackHandler, 'exitApp').mockImplementation(() => {});

  return function press() {
    for (let i = handlers.length - 1; i >= 0; i--) {
      if (handlers[i]?.()) return;
    }
    BackHandler.exitApp();
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  platform.OS = originalOS;
});

function renderCustomerDialog() {
  const onOpenChange = vi.fn();
  const connector = createTestConnector('woo');
  const dialog = (customers: (typeof wooCustomerDoc)[]) => (
    <ConnectorProvider connector={connector}>
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>Customers</DialogTitle>
          <CustomerSelect customers={customers} onSelect={vi.fn()} onSearch={vi.fn()} />
        </DialogContent>
      </Dialog>
      <PortalHost />
    </ConnectorProvider>
  );
  const { rerender } = render(dialog([]));
  expect(screen.getByTestId('customer-select-search')).toBeTruthy();
  rerender(dialog([wooCustomerDoc]));
  expect(screen.getByTestId('customer-select-list')).toBeTruthy();
  return onOpenChange;
}

it('CSD1: Android back dismisses the dialog when customer results arrive after opening', () => {
  const press = installFakeBackHandler();
  const onOpenChange = renderCustomerDialog();
  act(press);
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  expect(BackHandler.exitApp).not.toHaveBeenCalled();
});

it('CSD2: Android back reaches the system with CustomerSelect alone', () => {
  const press = installFakeBackHandler();
  render(
    <ConnectorProvider connector={createTestConnector('woo')}>
      <CustomerSelect customers={[wooCustomerDoc]} onSelect={vi.fn()} onSearch={vi.fn()} />
    </ConnectorProvider>
  );
  expect(screen.getByTestId('customer-select-list')).toBeTruthy();
  act(press);
  expect(BackHandler.exitApp).toHaveBeenCalledTimes(1);
});

it('CSD3: web Escape dismisses the dialog when customer results arrive after opening', () => {
  const onOpenChange = renderCustomerDialog();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});
