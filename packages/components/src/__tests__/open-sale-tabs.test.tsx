import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, Animated } from 'react-native';
import { formatMoney } from '@tallyui/core';
import type { OpenSale } from '@tallyui/pos';
import { CROSSFADE, EASE, NEW_TAB_WIDTH, PLUS_WIDTH } from '../lib/motion';
import { OpenSaleTabs } from '../sale/open-sale-tabs';
import { findFiber, renderedClassName, renderedClasses } from './fiber';

const dimensions = { width: 1280, height: 800 };
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ ...dimensions, scale: 1, fontScale: 1 }),
}));

const sale = (id: string, extra: Partial<OpenSale> = {}): OpenSale => ({
  id, itemCount: 1, totalMinor: 2250, paidMinor: 0, balanceDueMinor: 2250, current: false, ...extra,
});
const eur = (amount: number) => formatMoney({ amount, currency: 'EUR' });

function renderTabs(sales: OpenSale[]) {
  const onSelect = vi.fn();
  const onNew = vi.fn();
  render(<OpenSaleTabs sales={sales} currency="EUR" onSelect={onSelect} onNew={onNew} />);
  return { onSelect, onNew };
}

afterEach(cleanup);

describe('OpenSaleTabs', () => {
  it('uses the billing name before the customer name and guest contents', () => {
    renderTabs([
      sale('a', { billingName: 'Jane Doe', itemCount: 2 }),
      sale('b', { customerName: 'Alice', billingName: 'Jane Doe' }),
      sale('c', { customerName: 'Alice' }),
    ]);
    expect(screen.getByTestId('open-sale-tab-a-who').textContent).toBe('Jane Doe');
    expect(screen.getByTestId('open-sale-tab-b-who').textContent).toBe('Jane Doe');
    expect(screen.getByTestId('open-sale-tab-c-who').textContent).toBe('Alice');
  });

  it('NC1: the tab is min-w-0 and its name is capped at max-w-52', () => {
    // v2 cart/tabs.tsx: TAB has min-w-0 and the who Text is max-w-52 with numberOfLines={1}.
    renderTabs([sale('a', { billingName: 'Alexandra Montgomery-Fitzwilliam', current: true }), sale('b', { billingName: 'Alexandra Montgomery-Fitzwilliam' })]);
    for (const id of ['a', 'b']) {
      const tab = screen.getByTestId(`open-sale-tab-${id}`);
      const whoNode = screen.getByTestId(`open-sale-tab-${id}-who`);
      expect(findFiber(tab, (fiber) => typeof fiber.type !== 'string' && fiber.memoizedProps?.testID === `open-sale-tab-${id}`)?.memoizedProps?.className).toContain('min-w-0');
      const who = findFiber(whoNode, (fiber) => typeof fiber.type !== 'string' && fiber.memoizedProps?.testID === `open-sale-tab-${id}-who`);
      expect(String(who?.memoizedProps?.className).split(/\s+/)).toContain('max-w-52');
      expect(renderedClasses(whoNode)).toContain('max-w-52');
      expect(who?.memoizedProps?.numberOfLines).toBe(1);
      // RN-web's one-line maxWidth 100% outranks the class on web, so the cap is inline too.
      expect(whoNode.style.maxWidth).toBe('208px');
    }
  });

  it('MW1: every tab has v2\'s 96 px floor and does not shrink', () => {
    renderTabs([sale('a', { current: true }), sale('b', { itemCount: 0, totalMinor: 0 })]);
    for (const id of ['a', 'b']) {
      const tab = screen.getByTestId(`open-sale-tab-${id}`);
      expect(tab.style.minWidth).toBe('96px');
      expect(tab.style.flexShrink).toBe('0');
    }
  });

  it("labels each tab by its customer or contents, with the sale's total", () => {
    renderTabs([
      sale('a', { customerName: 'Alice', itemCount: 2, firstItem: 'Shirt' }),
      sale('b', { firstItem: 'Shirt', totalMinor: 1250, current: true }),
      sale('c', { itemCount: 2, firstItem: 'Shirt', totalMinor: 1000 }),
    ]);
    expect(screen.getByTestId('open-sale-tab-a-who').textContent).toBe('Alice');
    expect(screen.getByTestId('open-sale-tab-b-who').textContent).toBe('Guest · Shirt');
    expect(screen.getByTestId('open-sale-tab-c-who').textContent).toBe('Guest · 2 items');
    expect(screen.getByTestId('open-sale-tab-a-amount').textContent).toBe(eur(2250));
    expect(screen.getByTestId('open-sale-tab-b-amount').textContent).toBe(eur(1250));
    expect(screen.getByTestId('open-sale-tab-c-amount').textContent).toBe(eur(1000));
    expect(screen.getByTestId('open-sale-tab-b').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('open-sale-tab-a').getAttribute('aria-selected')).toBe('false');
    expect(screen.queryByTestId('new-sale-tab-label')).toBeNull();
  });

  it('shows the Partly paid chip on an inactive partly paid tab and only the words on the open one', () => {
    renderTabs([
      sale('a', { paidMinor: 1000, balanceDueMinor: 1250 }),
      sale('b', { paidMinor: 500, balanceDueMinor: 750, current: true }),
      sale('c', { paidMinor: 2250, balanceDueMinor: 0 }),
    ]);
    expect(screen.getByTestId('open-sale-chip-a').textContent).toBe(`Partly paid · ${eur(1250)} due`);
    expect(screen.queryByTestId('open-sale-tab-a-amount')).toBeNull();
    expect(screen.queryByTestId('open-sale-chip-b')).toBeNull();
    expect(screen.getByTestId('open-sale-status-b').textContent).toBe(`Partly paid · ${eur(750)} due`);
    expect(screen.queryByTestId('open-sale-chip-c')).toBeNull();
    expect(screen.getByTestId('open-sale-tab-c-amount').textContent).toBe(eur(2250));
  });

  it('OT1: the current receipt tab shows Paid · receipt in place of the amount', () => {
    renderTabs([sale('a', { atReceipt: true, paidMinor: 2250, balanceDueMinor: 0, current: true })]);
    expect(screen.getByTestId('open-sale-status-a').textContent).toBe('Paid · receipt');
    expect(screen.queryByTestId('open-sale-tab-a-amount')).toBeNull();
    expect(screen.queryByTestId('open-sale-chip-a')).toBeNull();
  });

  it('OT2: an inactive receipt tab shows a success chip', () => {
    renderTabs([sale('a', { atReceipt: true, paidMinor: 2250, balanceDueMinor: 0 })]);
    const chip = screen.getByTestId('open-sale-chip-a');
    expect(chip.textContent).toBe('Paid · receipt');
    expect(renderedClassName(chip)).toContain('bg-success/15');
    expect(renderedClassName(chip)).not.toContain('bg-warning');
    expect(renderedClassName(chip)).not.toContain('bg-info');
    const dot = renderedClasses(chip.children[0]);
    expect(dot).toContain('bg-success');
    expect(dot).toContain('h-1.5');
    expect(dot).not.toContain('bg-info');
    expect(dot).not.toContain('bg-warning');
  });

  it('OT3: awaiting store takes precedence over the receipt', () => {
    renderTabs([sale('a', { atReceipt: true, awaitingStore: true, paidMinor: 2250, balanceDueMinor: 0 })]);
    expect(screen.getByTestId('open-sale-chip-a').textContent).toBe('Paid · awaiting store');
  });

  it('OT4: atReceipt false leaves the amount in place', () => {
    renderTabs([sale('a', { atReceipt: false, paidMinor: 2250, balanceDueMinor: 0, current: true })]);
    expect(screen.getByTestId('open-sale-tab-a-amount').textContent).toBe(eur(2250));
    expect(screen.queryByTestId('open-sale-status-a')).toBeNull();
  });

  it('an awaiting-store tab reads Paid · awaiting store with nothing due, on a warning chip when inactive', () => {
    renderTabs([
      sale('a', { awaitingStore: true, paidMinor: 2250, balanceDueMinor: 0 }),
      sale('b', { awaitingStore: true, paidMinor: 2250, balanceDueMinor: 0, current: true }),
    ]);
    const chip = screen.getByTestId('open-sale-chip-a');
    expect(chip.textContent).toBe('Paid · awaiting store');
    expect(renderedClassName(chip)).toContain('bg-warning/15');
    expect(renderedClassName(chip)).not.toContain('bg-info');
    expect(screen.queryByTestId('open-sale-tab-a-amount')).toBeNull();
    expect(screen.queryByTestId('open-sale-tab-a-age')).toBeNull();
    expect(screen.queryByTestId('open-sale-chip-b')).toBeNull();
    expect(screen.getByTestId('open-sale-status-b').textContent).toBe('Paid · awaiting store');
  });

  it('an awaiting-store tab with a balance reads Awaiting store · due, ahead of Partly paid', () => {
    renderTabs([sale('a', { awaitingStore: true, paidMinor: 1000, balanceDueMinor: 1250 })]);
    expect(screen.getByTestId('open-sale-chip-a').textContent).toBe(`Awaiting store · ${eur(1250)} due`);
  });

  it('awaitingStore false or unset changes nothing', () => {
    renderTabs([sale('a', { awaitingStore: false }), sale('b', { paidMinor: 1000, balanceDueMinor: 1250 })]);
    expect(screen.getByTestId('open-sale-tab-a-amount').textContent).toBe(eur(2250));
    expect(screen.queryByTestId('open-sale-chip-a')).toBeNull();
    const chip = screen.getByTestId('open-sale-chip-b');
    expect(chip.textContent).toBe(`Partly paid · ${eur(1250)} due`);
    expect(renderedClassName(chip)).toContain('bg-info/15');
  });

  it('a parked awaiting-store tab shows no age', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      vi.setSystemTime(new Date('2026-11-17T12:00:00.000Z'));
      renderTabs([sale('a', { awaitingStore: true, balanceDueMinor: 0, openedAt: '2026-11-17T07:00:00Z' })]);
      expect(screen.queryByTestId('open-sale-tab-a-age')).toBeNull();
      expect(screen.getByTestId('open-sale-chip-a').textContent).toBe('Paid · awaiting store');
    } finally { vi.useRealTimers(); }
  });

  it('draws the new-sale cell as a thin 18px plus icon, not a "+" character', async () => {
    renderTabs([sale('a', { current: true })]);
    await act(async () => {});
    const cell = screen.getByTestId('new-sale-tab');
    const svg = cell.querySelector('svg')!;
    expect(svg).not.toBeNull();
    expect(svg.getAttribute('width')).toBe('18');
    expect(svg.getAttribute('height')).toBe('18');
    expect(svg.getAttribute('stroke-width')).toBe('1.5');
    expect(cell.textContent).not.toContain('+');
    expect(svg.getAttribute('class')).not.toContain('text-primary');
    cleanup();
    renderTabs([sale('a')]);
    await act(async () => {});
    expect(screen.getByTestId('new-sale-tab').querySelector('svg')?.getAttribute('class')).toContain('text-primary');
  });

  it('selects the pressed tab, and + starts a new sale unless the cart is already blank', () => {
    const live = renderTabs([sale('a'), sale('b', { current: true })]);
    fireEvent.click(screen.getByTestId('open-sale-tab-a'));
    expect(live.onSelect).toHaveBeenCalledWith('a');
    fireEvent.click(screen.getByTestId('new-sale-tab'));
    expect(live.onNew).toHaveBeenCalledTimes(1);
    cleanup();
    const blank = renderTabs([sale('a')]);
    expect(screen.getByTestId('new-sale-tab-label').textContent).toBe('New');
    expect(screen.getByTestId('new-sale-tab').getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByTestId('new-sale-tab'));
    expect(blank.onNew).not.toHaveBeenCalled();
  });

  it('+ on the blank cart calls onNewWhenBlank and not onNew; on a live sale onNew and not onNewWhenBlank', () => {
    const onSelect = vi.fn();
    const onNew = vi.fn();
    const onNewWhenBlank = vi.fn();
    render(<OpenSaleTabs sales={[sale('a')]} currency="EUR" onSelect={onSelect} onNew={onNew} onNewWhenBlank={onNewWhenBlank} />);
    const cell = screen.getByTestId('new-sale-tab');
    fireEvent.click(cell);
    expect(onNewWhenBlank).toHaveBeenCalledTimes(1);
    expect(onNew).not.toHaveBeenCalled();
    fireEvent.keyDown(cell, { key: ' ' });
    expect(onNewWhenBlank).toHaveBeenCalledTimes(2);
    cleanup();
    onNewWhenBlank.mockClear();
    render(<OpenSaleTabs sales={[sale('a'), sale('b', { current: true })]} currency="EUR" onSelect={onSelect} onNew={onNew} onNewWhenBlank={onNewWhenBlank} />);
    fireEvent.click(screen.getByTestId('new-sale-tab'));
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(onNewWhenBlank).not.toHaveBeenCalled();
  });
});

describe('OpenSaleTabs arrow keys (web)', () => {
  const abc = (current?: string) => ['a', 'b', 'c'].map((id) => sale(id, { current: id === current }));
  const key = (testID: string, k: string) => fireEvent.keyDown(screen.getByTestId(testID), { key: k });
  const none = (tabs: { onSelect: ReturnType<typeof vi.fn>; onNew: ReturnType<typeof vi.fn> }) => {
    expect(tabs.onSelect).not.toHaveBeenCalled();
    expect(tabs.onNew).not.toHaveBeenCalled();
  };

  it('→ on a tab selects the next sale', () => {
    const tabs = renderTabs(abc('b'));
    key('open-sale-tab-b', 'ArrowRight');
    expect(tabs.onSelect).toHaveBeenCalledWith('c');
  });

  it('← on a tab selects the previous sale', () => {
    const tabs = renderTabs(abc('b'));
    key('open-sale-tab-b', 'ArrowLeft');
    expect(tabs.onSelect).toHaveBeenCalledWith('a');
    expect(tabs.onSelect).toHaveBeenCalledTimes(1);
  });

  it('→ from the last sale lands on New, and ← from New lands on the last sale', () => {
    const last = renderTabs(abc('c'));
    key('open-sale-tab-c', 'ArrowRight');
    expect(last.onNew).toHaveBeenCalledTimes(1);
    expect(last.onSelect).not.toHaveBeenCalled();
    cleanup();
    const blank = renderTabs(abc());
    key('new-sale-tab', 'ArrowLeft');
    expect(blank.onSelect).toHaveBeenCalledWith('c');
  });

  it('no wrap at the ends', () => {
    const first = renderTabs(abc('a'));
    key('open-sale-tab-a', 'ArrowLeft');
    none(first);
    cleanup();
    const blank = renderTabs(abc());
    key('new-sale-tab', 'ArrowRight');
    none(blank);
  });

  it('other keys and pre-handled events do nothing', () => {
    const tabs = renderTabs(abc('b'));
    key('open-sale-tab-b', 'Enter');
    const tab = screen.getByTestId('open-sale-tab-b');
    // A capture listener on the tab handles the key first, as a nested widget would.
    tab.addEventListener('keydown', (event) => event.preventDefault(), { capture: true });
    fireEvent.keyDown(tab, { key: 'ArrowRight' });
    none(tabs);
  });

  it('focus follows a key step', () => {
    const onSelect = vi.fn();
    const onNew = vi.fn();
    const ui = (current: string) => <OpenSaleTabs sales={abc(current)} currency="EUR" onSelect={onSelect} onNew={onNew} />;
    const { rerender } = render(ui('b'));
    key('open-sale-tab-b', 'ArrowRight');
    rerender(ui('c'));
    expect(document.activeElement).toBe(screen.getByTestId('open-sale-tab-c'));
    fireEvent.click(screen.getByTestId('open-sale-tab-a'));
    expect(onSelect).toHaveBeenLastCalledWith('a');
    rerender(ui('a'));
    expect(document.activeElement).toBe(screen.getByTestId('open-sale-tab-c'));
  });
});

describe('OpenSaleTabs age', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('2026-11-17T12:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it("sets a parked tab's total and age one step up, at v2's key size", async () => {
    renderTabs([sale('a', { openedAt: '2026-11-17T07:00:00Z' }), sale('d', { current: true })]);
    await act(async () => {});
    const amount = renderedClassName(screen.getByTestId('open-sale-tab-a-amount'));
    const age = renderedClassName(screen.getByTestId('open-sale-tab-a-age'));
    expect(amount).toContain('text-sm');
    expect(amount).not.toContain('text-xs');
    expect(age).toContain('text-sm');
    expect(age).not.toContain('text-xs');
  });

  it('shows the age in hours after the total once a parked sale has waited an hour', () => {
    renderTabs([
      sale('a', { openedAt: '2026-11-17T07:00:00Z' }),
      sale('b', { openedAt: '2026-11-17T11:30:00Z' }),
      sale('c', { openedAt: '2026-11-17T10:59:00Z' }),
      sale('d', { current: true }),
    ]);
    expect(screen.getByTestId('open-sale-tab-a-age').textContent).toBe('5 h');
    expect(screen.getByTestId('open-sale-tab-a-amount').textContent).toBe(`${eur(2250)} · 5 h`);
    expect(screen.getByTestId('open-sale-tab-c-age').textContent).toBe('1 h');
    expect(screen.queryByTestId('open-sale-tab-b-age')).toBeNull();
    expect(screen.queryByTestId('open-sale-tab-d-age')).toBeNull();
  });

  it('shows the age at exactly the threshold, as OpenSalesList', () => {
    renderTabs([
      sale('a', { openedAt: '2026-11-17T11:00:00Z' }),
      sale('b', { openedAt: '2026-11-17T11:00:01Z' }),
    ]);
    expect(screen.getByTestId('open-sale-tab-a-age').textContent).toBe('1 h');
    expect(screen.queryByTestId('open-sale-tab-b-age')).toBeNull();
  });

  it('ages a tab from when the sale was opened, not when it was parked (v2 date_created)', async () => {
    renderTabs([
      sale('a', { openedAt: '2026-11-17T10:00:00Z', parkedAt: '2026-11-17T11:50:00Z' }),
      sale('b', { openedAt: '2026-11-17T11:50:00Z', parkedAt: '2026-11-17T07:00:00Z' }),
    ]);
    await act(async () => {});
    expect(screen.getByTestId('open-sale-tab-a-age').textContent).toBe('2 h');
    expect(screen.getByTestId('open-sale-tab-a-amount').textContent).toBe(`${eur(2250)} · 2 h`);
    expect(screen.queryByTestId('open-sale-tab-b-age')).toBeNull();
  });

  it('the current tab ages too, as v2', async () => {
    renderTabs([sale('a', { current: true, openedAt: '2026-11-17T09:00:00Z' })]);
    await act(async () => {});
    expect(screen.getByTestId('open-sale-tab-a-age').textContent).toBe('3 h');
  });

  it('a sale with no openedAt shows no age, whatever its parkedAt', async () => {
    renderTabs([sale('a', { parkedAt: '2026-11-17T07:00:00Z' })]);
    await act(async () => {});
    expect(screen.queryByTestId('open-sale-tab-a-age')).toBeNull();
  });

  it('ageWarningAfterMs moves the threshold', () => {
    const props = { currency: 'EUR', onSelect: vi.fn(), onNew: vi.fn() };
    const sales = [
      sale('a', { openedAt: '2026-11-17T11:30:00Z' }),
      sale('b', { openedAt: '2026-11-17T11:55:00Z' }),
    ];
    const { rerender } = render(<OpenSaleTabs {...props} sales={sales} ageWarningAfterMs={10 * 60_000} />);
    expect(screen.getByTestId('open-sale-tab-a-age').textContent).toBe('1 h');
    expect(screen.queryByTestId('open-sale-tab-b-age')).toBeNull();

    rerender(<OpenSaleTabs {...props} sales={[sale('a', { openedAt: '2026-11-17T10:00:00Z' })]} ageWarningAfterMs={3 * 3_600_000} />);
    expect(screen.queryByTestId('open-sale-tab-a-age')).toBeNull();
  });

  it('rounds to the nearest hour', () => {
    renderTabs([sale('a', { openedAt: '2026-11-17T09:20:00Z' })]);
    expect(screen.getByTestId('open-sale-tab-a-age').textContent).toBe('3 h');
  });

  it('a partly paid tab shows its chip and no age', () => {
    renderTabs([sale('a', { openedAt: '2026-11-17T07:00:00Z', paidMinor: 1000, balanceDueMinor: 1250 })]);
    expect(screen.getByTestId('open-sale-chip-a')).not.toBeNull();
    expect(screen.queryByTestId('open-sale-tab-a-age')).toBeNull();
  });

  it('an unparseable openedAt shows no age', () => {
    renderTabs([sale('a', { openedAt: 'not a date' })]);
    expect(screen.queryByTestId('open-sale-tab-a-age')).toBeNull();
  });

  it('the age appears when the minute tick crosses the hour', () => {
    renderTabs([sale('a', { openedAt: '2026-11-17T11:00:30Z' })]);
    expect(screen.queryByTestId('open-sale-tab-a-age')).toBeNull();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByTestId('open-sale-tab-a-age').textContent).toBe('1 h');
  });
});

describe('OpenSaleTabs + cell motion', () => {
  type Done = (result: { finished: boolean }) => void;
  let held: Done[] = [];
  const animation = () => ({ start: (cb?: Done) => { if (cb) held.push(cb); }, stop() {}, reset() {} }) as unknown as Animated.CompositeAnimation;
  const timed = (toValue: number) => expect(Animated.timing).toHaveBeenCalledWith(expect.anything(),
    expect.objectContaining({ toValue, duration: CROSSFADE, easing: EASE, useNativeDriver: false }));
  const label = () => screen.queryByTestId('new-sale-tab-label');
  // Renders one sale, open when `current`, and returns a switch to rerender it open or not (false is the blank cart).
  async function tabs(current: boolean) {
    const ui = (open: boolean) => <OpenSaleTabs sales={[sale('a', { current: open })]} currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} />;
    const view = render(ui(current));
    await act(async () => {});
    return (open: boolean) => view.rerender(ui(open));
  }

  beforeEach(() => {
    held = [];
    vi.spyOn(Animated, 'timing').mockImplementation(animation);
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  });
  afterEach(() => vi.restoreAllMocks());

  it('T1: onto the blank cart the + cell widens and New fades in; back, it narrows and New fades out', async () => {
    const to = await tabs(true);
    to(false);
    expect(Animated.timing).toHaveBeenCalledTimes(2);
    timed(NEW_TAB_WIDTH);
    timed(1);
    vi.mocked(Animated.timing).mockClear();
    to(true);
    expect(Animated.timing).toHaveBeenCalledTimes(2);
    timed(PLUS_WIDTH);
    timed(0);
  });

  it('T2: New stays mounted until its fade out finishes', async () => {
    const to = await tabs(false);
    expect(label()?.textContent).toBe('New');
    to(true);
    expect(label()?.textContent).toBe('New');
    act(() => held.forEach((done) => done({ finished: false })));
    expect(label()).not.toBeNull();
    act(() => held.forEach((done) => done({ finished: true })));
    expect(label()).toBeNull();
  });

  it.each([
    ['reduced', () => vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true)],
    ['unknown', () => vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValue(new Promise<boolean>(() => {}))],
  ])('T3: %s motion jumps: no timing, and New mounts and unmounts at once', async (_, motion) => {
    motion();
    const to = await tabs(true);
    expect(label()).toBeNull();
    to(false);
    expect(label()?.textContent).toBe('New');
    to(true);
    expect(label()).toBeNull();
    expect(Animated.timing).not.toHaveBeenCalled();
  });

  it('T4: the first render animates nothing, blank or not', async () => {
    await tabs(false);
    expect(label()?.textContent).toBe('New');
    cleanup();
    await tabs(true);
    expect(label()).toBeNull();
    expect(Animated.timing).not.toHaveBeenCalled();
  });

  it("T5: the + cell renders the width and New's opacity it ends on", async () => {
    // react-native-web renders the Animated values as inline DOM styles; the Pressable's parent is the width wrapper.
    const width = () => screen.getByTestId('new-sale-tab').parentElement?.style.width;
    const opacity = () => label()?.parentElement?.style.opacity;
    await tabs(true);
    expect(width()).toBe(`${PLUS_WIDTH}px`);
    cleanup();
    await tabs(false);
    expect(width()).toBe(`${NEW_TAB_WIDTH}px`);
    expect(opacity()).toBe('1');
    cleanup();
    vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
    const to = await tabs(true);
    to(false);
    expect(width()).toBe(`${NEW_TAB_WIDTH}px`);
    expect(opacity()).toBe('1');
    to(true);
    expect(width()).toBe(`${PLUS_WIDTH}px`);
    expect(label()).toBeNull();
  });
});
