import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PanResponder, Text, View, type GestureResponderEvent, type PanResponderGestureState } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CartLineStrip } from '../cart/cart-line-strip';
import { POSLayout } from '../layout/pos-layout';
import { Cart } from '../sale/cart';
import { blue, click, SaleHarness, sale, traits } from './sale-harness';

const tablet = { width: 1024, height: 768, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => tablet,
}));

afterEach(cleanup);

function renderedClassName(node: Element) {
  const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'))!;
  const propsKey = Object.keys(node).find((name) => name.startsWith('__reactProps$'))!;
  type Fiber = { type?: unknown; memoizedProps?: { className?: string }; return?: Fiber; alternate?: Fiber };
  let fiber = (node as unknown as Record<string, Fiber>)[key];
  // After an update the alternate may be the fiber whose props the node holds.
  if (fiber.memoizedProps !== (node as unknown as Record<string, unknown>)[propsKey]) fiber = fiber.alternate!;
  while (fiber && (typeof fiber.type === 'string' || fiber.memoizedProps?.className === undefined)) fiber = fiber.return!;
  return fiber.memoizedProps?.className;
}

describe('cart column and row styling', () => {
  it('the split cart column is white with a left rule', () => {
    render(<POSLayout layout="split" browseSlot={<Text>Products</Text>} cartSlot={<Text>Cart items</Text>} />);
    expect(renderedClassName(screen.getByTestId('pos-cart-column'))?.split(' '))
      .toEqual(expect.arrayContaining(['bg-card', 'border-l', 'border-border']));
  });

  it('the stacked layouts have no white cart column', () => {
    for (const tabBar of ['top', 'bottom'] as const) {
      const { container, unmount } = render(<POSLayout layout="stacked" tabBar={tabBar} browseSlot={<Text>Products</Text>} cartSlot={<Text>Cart items</Text>} />);
      fireEvent.click(screen.getByText('Cart'));
      expect(screen.queryByTestId('pos-cart-column')).toBeNull();
      const root = container.firstElementChild!;
      for (let el = screen.getByText('Cart items'); ; el = el.parentElement!) {
        expect(renderedClassName(el)?.split(' ')).not.toContain('bg-card');
        if (el === root) break;
      }
      expect(renderedClassName(root)?.split(' ')).toContain('bg-background');
      unmount();
    }
  });

  it('the line body is white', () => {
    render(<CartLineStrip name="Bag" onRemove={vi.fn()}>{(wrapTotal) => <View>{wrapTotal(<Text>€1.20</Text>)}</View>}</CartLineStrip>);
    const classes = renderedClassName(screen.getByTestId('cart-line-body'))?.split(' ');
    expect(classes).toContain('bg-card');
    expect(classes).not.toContain('bg-background');
  });

  it('the line body stays white while it is dragged', async () => {
    const spy = vi.spyOn(PanResponder, 'create');
    try {
      render(<CartLineStrip name="Bag" onRemove={vi.fn()}>{(wrapTotal) => <View>{wrapTotal(<Text>€1.20</Text>)}</View>}</CartLineStrip>);
      await act(async () => {});
      const pan = spy.mock.calls[0]![0];
      const body = screen.getByTestId('cart-line-body');
      Object.assign(body, { setPointerCapture: vi.fn(), hasPointerCapture: vi.fn(() => true), releasePointerCapture: vi.fn() });
      const event = { touchHistory: { mostRecentTimeStamp: 0 } } as unknown as GestureResponderEvent;
      const gesture = { dx: 0, dy: 0, vx: 0, vy: 0, stateID: 0, moveX: 0, moveY: 0, x0: 0, y0: 0,
        numberActiveTouches: 1, _accountsForMovesUpTo: 0 } as PanResponderGestureState;
      act(() => pan.onPanResponderGrant!(event, gesture));
      const dragging = renderedClassName(body)?.split(' ');
      expect(dragging).toContain('web:select-none');
      expect(dragging).toContain('bg-card');
      expect(dragging).not.toContain('bg-background');
      act(() => pan.onPanResponderTerminate!(event, gesture));
      const ended = renderedClassName(body)?.split(' ');
      expect(ended).not.toContain('web:select-none');
      expect(ended).toContain('bg-card');
    } finally {
      spy.mockRestore();
    }
  });

  it('each cart line is a white row with a rule under it', () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => {
      sale.add(blue, traits);
      sale.add({ ...blue, variant: { ...blue.variant, id: 'red' } }, traits);
    });
    const blocks = screen.getAllByTestId('cart-line-block');
    expect(blocks).toHaveLength(2);
    for (const block of blocks) {
      expect(renderedClassName(block)?.split(' ')).toEqual(expect.arrayContaining(['border-b', 'border-border', 'bg-card']));
      expect(within(block).getAllByTestId('cart-line-row')).toHaveLength(1);
    }
  });

  it('each fee and shipping line is a white row with a rule under it', () => {
    render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    for (const [kind, name, amount] of [['Fee', 'Bag', '1.20'], ['Shipping', 'Delivery', '2.40']]) {
      click('Add charge');
      click(kind);
      fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: name } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: amount } });
      click('Add to Cart');
    }
    for (const id of ['cart-fee-0', 'cart-shipping-0']) {
      expect(renderedClassName(screen.getByTestId(id))?.split(' ')).toEqual(expect.arrayContaining(['border-b', 'border-border', 'bg-card']));
    }
  }, 20_000);
});
