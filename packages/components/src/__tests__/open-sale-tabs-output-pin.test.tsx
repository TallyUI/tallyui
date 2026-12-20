import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpenSale } from '@tallyui/pos';
import { OpenSaleTabs } from '../sale/open-sale-tabs';

const dimensions = { width: 1280, height: 800 };
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ ...dimensions, scale: 1, fontScale: 1 }),
}));

const sale = (id: string, extra: Partial<OpenSale> = {}): OpenSale => ({
  id, itemCount: 1, totalMinor: 2250, paidMinor: 0, balanceDueMinor: 2250, current: false, ...extra,
});

afterEach(() => {
  vi.useRealTimers();
});

describe('OpenSaleTabs output pin', () => {
  it('renders the same DOM for every tab state', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T12:00:00Z'));
    const sales = [
      sale('a', { billingName: 'Jane Doe', customerName: 'Alice', itemCount: 2 }),
      sale('b', { customerName: 'Alice' }),
      sale('c', { itemCount: 1, firstItem: 'Shirt' }),
      sale('d', { itemCount: 3 }),
      sale('e', { itemCount: 0 }),
      sale('f', { paidMinor: 1000, balanceDueMinor: 1250 }),
      sale('g', { awaitingStore: true, paidMinor: 2250, balanceDueMinor: 0 }),
      sale('h', { awaitingStore: true, balanceDueMinor: 2250 }),
      sale('i', { openedAt: '2026-12-19T07:00:00Z' }),
      sale('j', { current: true, paidMinor: 1000, balanceDueMinor: 1250 }),
    ];
    const { container, unmount } = render(<OpenSaleTabs currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} sales={sales} />);
    expect(container.innerHTML).toMatchSnapshot();
    unmount();
  });
});
