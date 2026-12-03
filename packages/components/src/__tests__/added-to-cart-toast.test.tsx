import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '../i18n';
import { AddedToCartToast } from '../shell/added-to-cart-toast';

const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const toast = () => screen.queryByTestId('added-to-cart-toast');
const firstAdd = (wrapper?: React.ComponentType<React.PropsWithChildren>) => {
  const view = render(<AddedToCartToast added={null} />, { wrapper });
  view.rerender(<AddedToCartToast added={{ key: 1, name: 'Shirt' }} />);
  return view;
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); cleanup(); });

describe('AddedToCartToast', () => {
  it('(c2) translates the named first add and subsequent count', () => {
    const fr = { 'added_to_cart_toast.named': '{name} au panier', 'added_to_cart_toast.count_other': '{count} articles au panier' };
    const { rerender } = firstAdd(({ children }) => <I18nProvider locale="fr" resources={{ fr }}>{children}</I18nProvider>);
    expect(toast()?.textContent).toContain('Shirt au panier');
    rerender(<AddedToCartToast added={{ key: 2 }} />);
    expect(toast()?.textContent).toContain('2 articles au panier');
  });

  it('(c2b) selects the Arabic dual for two adds', () => {
    const ar = { 'added_to_cart_toast.count_two': 'أضيف عنصران', 'added_to_cart_toast.count_few': 'أضيفت {count} عناصر', 'added_to_cart_toast.count_other': 'أضيف {count} عنصرًا' };
    const { rerender } = firstAdd(({ children }) => <I18nProvider locale="ar" resources={{ ar }}>{children}</I18nProvider>);
    rerender(<AddedToCartToast added={{ key: 2 }} />);
    expect(toast()?.textContent).toContain('أضيف عنصران');
  });

  it('shows nothing before the first add', () => {
    render(<AddedToCartToast added={null} />);
    expect(toast()).toBeNull();
  });

  it('names the product on the first add', () => {
    firstAdd();
    expect(toast()?.textContent).toContain('Shirt added to cart');
  });

  it('a second add while open shows the running count in the same toast', () => {
    const { rerender } = firstAdd();
    rerender(<AddedToCartToast added={{ key: 2, name: 'Mug' }} />);
    expect(screen.getAllByTestId('added-to-cart-toast')).toHaveLength(1);
    expect(toast()?.textContent).toContain('2 items added to cart');
    expect(toast()?.textContent).not.toContain('Mug');
  });

  it('each add restarts the 4 s timer', () => {
    const { rerender } = firstAdd();
    advance(3_000);
    rerender(<AddedToCartToast added={{ key: 2, name: 'Mug' }} />);
    advance(3_000);
    expect(toast()).not.toBeNull();
    advance(1_001);
    expect(toast()).toBeNull();
  });

  it('the count resets after it closes', () => {
    const { rerender } = firstAdd();
    advance(4_001);
    expect(toast()).toBeNull();
    rerender(<AddedToCartToast added={{ key: 2, name: 'Mug' }} />);
    expect(toast()?.textContent).toContain('Mug added to cart');
    expect(toast()?.textContent).not.toContain('items');
  });

  it('Close hides it and resets the count', () => {
    const { rerender } = firstAdd();
    fireEvent.click(screen.getByLabelText('Close'));
    expect(toast()).toBeNull();
    rerender(<AddedToCartToast added={{ key: 2, name: 'Mug' }} />);
    expect(toast()?.textContent).toContain('Mug added to cart');
  });

  it('the same key twice is one add', () => {
    const { rerender } = firstAdd();
    rerender(<AddedToCartToast added={{ key: 1, name: 'Shirt' }} />);
    expect(toast()?.textContent).toContain('Shirt added to cart');
    rerender(<AddedToCartToast added={{ key: 2, name: 'Mug' }} />);
    expect(toast()?.textContent).toContain('2 items added to cart');
  });
});
