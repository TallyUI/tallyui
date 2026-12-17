import { expect, it } from 'vitest';
import { createOrderBuilder } from '../order';
import { changeOverCash, finalizeOrder } from './finalize';
import { uuidv7 } from './uuidv7';

const card = (amountMinor: number) => ({ method: 'external', captureMode: 'server', status: 'captured', id: uuidv7(), amountMinor } as const);
const cash = (amountMinor: number) => ({ method: 'cash', amountMinor } as const);
const tendered = { ...cash(500), tenderedMinor: 1000, changeMinor: 500 };
it.each([
  ['cash only', [cash(2000)], 0, null], ['split change', [card(1000), tendered], 0, null],
  ['cash without tenderedMinor', [card(1000), cash(700)], 0, null], ['over-capture with tendered cash', [card(1200), tendered], 200, 'change exceeds cash'],
  ['over-capture without cash', [card(1700)], 200, 'change exceeds cash'], ['underpaid', [card(800), cash(500)], 0, 'underpaid'],
] as const)('C1: change over cash agrees with finalize for %s', (_name, payments, excess, refusal) => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ name: 'Item', productId: 'item', unitPrice: { amount: 1500, currency: 'EUR' } });
  for (const payment of payments) builder.addPayment(payment);
  const order = builder.getSnapshot(), finalize = () => finalizeOrder(order, { capabilities: { orderCreate: 12 } });
  expect(changeOverCash(order)).toBe(excess);
  if (refusal) expect(finalize).toThrow(new Error(`finalize: ${refusal}`));
  else expect(finalize).not.toThrow();
});
