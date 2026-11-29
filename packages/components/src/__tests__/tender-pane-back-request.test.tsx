import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Tender } from '../sale/tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const cancelView = () => screen.queryByTestId('tender-cancel-view');
afterEach(cleanup);

function start({ initial, cashLeg, beforeTake, beforeVoid }: {
  initial?: number; cashLeg?: boolean; beforeTake?: Parameters<typeof Tender>[0]['beforeTake'];
  beforeVoid?: Parameters<typeof Tender>[0]['beforeVoid'];
} = {}) {
  const root = render(<SaleHarness settings={settings}>{() => null}</SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 2000));
  act(() => sale.startTender('cash'));
  if (cashLeg) act(() => { sale.addTender({ method: 'cash', amountMinor: 500 }); });
  const request = (value?: number) => root.rerender(<SaleHarness settings={settings}>
    {(sale) => <Tender sale={sale} back={false} backRequest={value} beforeTake={beforeTake} beforeVoid={beforeVoid} />}
  </SaleHarness>);
  request(initial);
  return request;
}

it('B1: a host Back opens the cancel-payment view without a pane Back button', () => {
  const request = start({ cashLeg: true });
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  request(1);
  expect(cancelView()).not.toBeNull();
});

it('B2: a host Back leaves tender when nothing was taken', () => {
  const request = start();
  expect(sale.stage.kind).toBe('tender');
  request(1);
  expect(sale.stage.kind).not.toBe('tender');
});

it('B3: mount, unchanged, and undefined requests do nothing', () => {
  const request = start({ initial: 5, cashLeg: true });
  expect(cancelView()).toBeNull();
  request(5);
  expect(cancelView()).toBeNull();
  request(undefined);
  expect(cancelView()).toBeNull();
  request(6);
  expect(cancelView()).not.toBeNull();
});

it('B4: a request during a pending take is discarded, not deferred', async () => {
  let resolve!: (approved: boolean) => void;
  const request = start({ beforeTake: () => new Promise<boolean>((done) => { resolve = done; }) });
  fireEvent.click(screen.getByTestId('tender-take'));
  expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).toBe('true');
  request(1);
  expect(cancelView()).toBeNull();
  expect(sale.stage.kind).toBe('tender');
  await act(async () => { resolve(false); });
  expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).not.toBe('true');
  expect(sale.stage.kind).toBe('tender');
});

it('B5: keeping the payment requires a fresh request to reopen the view', () => {
  const request = start({ cashLeg: true });
  request(1);
  expect(cancelView()).not.toBeNull();
  fireEvent.click(screen.getByTestId('tender-cancel-keep'));
  expect(cancelView()).toBeNull();
  request(1);
  expect(cancelView()).toBeNull();
  request(2);
  expect(cancelView()).not.toBeNull();
  request(3);
  expect(cancelView()).not.toBeNull();
  fireEvent.click(screen.getByTestId('tender-cancel-keep'));
  expect(cancelView()).toBeNull();
});

it('B6: a request leaves the cancel view open when its only leg is voided elsewhere', async () => {
  let resolve!: (approved: boolean) => void;
  const beforeVoid = vi.fn(() => new Promise<boolean>((done) => { resolve = done; }));
  const request = start({ cashLeg: true, beforeVoid });
  request(1);
  expect(cancelView()).not.toBeNull();
  await act(async () => { fireEvent.click(screen.getByTestId('tender-cancel-confirm')); });
  expect(beforeVoid).toHaveBeenCalledTimes(1);
  act(() => { sale.voidTender(sale.order.payments[0].id); });
  request(2);
  expect(sale.stage.kind).toBe('tender');
  expect(cancelView()).not.toBeNull();
  await act(async () => { resolve(false); });
});
