import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { Text } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderDetail } from '../order/order-detail';
import { RecordTabs, type RecordTab } from '../record';
import { ScaleProvider } from '../scale/scale-provider';
import { findFiber, ownClassName } from './fiber';

const matchMedia = window.matchMedia;

// jsdom has no matchMedia, which usePointer reads as a coarse pointer; this stub is a mouse.
function finePointer() {
  window.matchMedia = vi.fn((media: string) => ({
    media, matches: media === '(pointer: fine)' || media === '(hover: hover)',
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }) as unknown as MediaQueryList);
}

afterEach(() => {
  cleanup();
  window.matchMedia = matchMedia;
});

const order = { id: 35895, billing: { city: 'Paris' } };
const tabLabels = () => screen.getAllByRole('tab').map(tab => tab.textContent);
const selected = () => screen.getAllByRole('tab').find(tab => tab.getAttribute('aria-selected') === 'true')?.textContent;
// react-native-web writes aria-hidden only when true, so a shown panel has no attribute.
const isHidden = (el: HTMLElement) => {
  const panel = el.closest('[role="tabpanel"]');
  expect(panel).not.toBeNull();
  return panel?.getAttribute('aria-hidden') === 'true';
};

describe('RecordTabs', () => {
  const FLUSH_ROW = [
    'inline-flex', 'items-center', 'justify-center', 'h-auto', 'flex-row', 'rounded-none', 'border-b', 'border-border', 'bg-transparent', 'p-0',
  ];
  const INSET_ROW = [...FLUSH_ROW, 'mx-4'];

  it('draws the footer under every tab, outside the panels', () => {
    render(<RecordTabs json={order} tabs={[{ value: 'view', label: 'View', content: <Text>view body</Text> }]} footer={<Text>pinned</Text>} />);
    const footer = screen.getByTestId('record-tabs-footer');
    expect(footer.textContent).toContain('pinned');
    expect(footer.closest('[role="tabpanel"]')).toBeNull();
    fireEvent.click(screen.getByTestId('record-tabs-tab-json'));
    expect(isHidden(screen.getByText('view body'))).toBe(true);
    expect(document.body.contains(screen.getByText('pinned'))).toBe(true);
    expect(screen.getByText('pinned').closest('[role="tabpanel"]')).toBeNull();
    fireEvent.click(screen.getByTestId('record-tabs-tab-view'));
    expect(isHidden(screen.getByText('view body'))).toBe(false);
    expect(document.body.contains(screen.getByText('pinned'))).toBe(true);
  });

  it('draws no footer without one', () => {
    render(<RecordTabs json={order} tabs={[]} />);
    expect(screen.queryByTestId('record-tabs-footer')).toBeNull();
  });

  it('passes copyText to the JSON tab', () => {
    const copyText = vi.fn();
    render(<RecordTabs tabs={[{ value: 'view', label: 'View', content: <Text>V</Text> }]} json={order} copyText={copyText} />);
    fireEvent.click(screen.getByTestId('record-tabs-tab-json'));
    fireEvent.click(screen.getByTestId('record-tabs-json-copy-root'));
    expect(copyText).toHaveBeenCalledWith(JSON.stringify(order, null, 2));
  });

  it('(R1) hides the JSON tab\'s copy buttons until hovered by default, as v2', () => {
    render(<RecordTabs tabs={[{ value: 'view', label: 'View', content: <Text>V</Text> }]} json={order} copyText={vi.fn()} />);
    const own = ownClassName(screen.getByTestId('record-tabs-json-copy-root'));
    expect(own).toContain('web:can-hover:opacity-0');
    expect(own).toContain('web:group-hover:opacity-100');
  });

  it('(R2) shows the JSON tab\'s copy buttons with copyOnHover={false}', () => {
    render(<RecordTabs tabs={[{ value: 'view', label: 'View', content: <Text>V</Text> }]} json={order} copyText={vi.fn()} copyOnHover={false} />);
    expect(ownClassName(screen.getByTestId('record-tabs-json-copy-root'))).not.toContain('opacity-0');
  });

  it('(a) takes the labels from tabs, and JSON is always the last tab', () => {
    const tabs: RecordTab[] = [
      { value: 'view', label: 'View', content: <Text>V</Text> },
      { value: 'edit', label: 'Edit', content: <Text>E</Text> },
    ];
    const { rerender } = render(<RecordTabs tabs={tabs} json={order} />);
    expect(tabLabels()).toEqual(['View', 'Edit', 'JSON']);
    rerender(<RecordTabs tabs={tabs.slice(0, 1)} json={order} />);
    expect(tabLabels()).toEqual(['View', 'JSON']);
  });

  it('(b) falls back to the first tab for an unknown initialTab, and initialTab="json" opens JSON', () => {
    const tabs: RecordTab[] = [
      { value: 'view', label: 'View', content: <Text>V</Text> },
      { value: 'edit', label: 'Edit', content: <Text>E</Text> },
    ];
    render(<RecordTabs tabs={tabs} json={order} initialTab="nope" />);
    expect(selected()).toBe('View');
    expect(isHidden(screen.getByText('V'))).toBe(false);
    cleanup();
    render(<RecordTabs tabs={tabs} json={order} initialTab="edit" />);
    expect(selected()).toBe('Edit');
    cleanup();
    render(<RecordTabs tabs={tabs} json={order} initialTab="json" />);
    expect(selected()).toBe('JSON');
    expect(isHidden(screen.getByTestId('record-tabs-json'))).toBe(false);
    expect(isHidden(screen.getByText('V'))).toBe(true);
  });

  it('(c) mounts the View tab once and keeps its node while json, an Edit tab and the selected tab change', () => {
    let mounts = 0;
    function Probe() {
      useEffect(() => { mounts += 1; }, []);
      return <Text testID="view-probe">Probe</Text>;
    }
    const view: RecordTab = { value: 'view', label: 'View', content: <Probe /> };
    const edit: RecordTab = { value: 'edit', label: 'Edit', content: <Text>Edit form</Text> };
    const { rerender } = render(<RecordTabs tabs={[view]} json={undefined} />);
    const node = screen.getByTestId('view-probe');
    const same = () => {
      expect(screen.getByTestId('view-probe')).toBe(node);
      expect(mounts).toBe(1);
    };

    rerender(<RecordTabs tabs={[view]} json={order} />);
    same();
    rerender(<RecordTabs tabs={[view, edit]} json={order} />);
    same();
    expect(screen.getByText('Edit form')).toBeTruthy();
    rerender(<RecordTabs tabs={[view]} json={order} />);
    same();

    fireEvent.click(screen.getByTestId('record-tabs-tab-json'));
    expect(selected()).toBe('JSON');
    expect(isHidden(node)).toBe(true);
    fireEvent.click(screen.getByTestId('record-tabs-tab-view'));
    expect(selected()).toBe('View');
    same();
    expect(isHidden(node)).toBe(false);
  });

  it('(d) draws the JSON tab when json is undefined and shows the empty text', () => {
    render(<RecordTabs tabs={[{ value: 'view', label: 'View', content: <Text>V</Text> }]} json={undefined} />);
    expect(tabLabels()).toEqual(['View', 'JSON']);
    fireEvent.click(screen.getByTestId('record-tabs-tab-json'));
    expect(selected()).toBe('JSON');
    const empty = screen.getByText('No data');
    expect(screen.getByTestId('record-tabs-json').contains(empty)).toBe(true);
    expect(isHidden(empty)).toBe(false);
  });

  it('(e) shows OrderDetail\'s actions row on View and hides it on JSON', () => {
    const onReceipt = vi.fn();
    const detail = (
      <OrderDetail orderNumber="#35895" status="completed" lineItems={[{ name: 'Widget', quantity: 1, total: '$92.00' }]}
        subtotal="$92.00" tax="$9.20" total="$101.20" onReceipt={onReceipt} />
    );
    render(<RecordTabs tabs={[{ value: 'view', label: 'View', content: detail }]} json={order} />);
    const actions = screen.getByTestId('order-detail-actions');
    expect(isHidden(actions)).toBe(false);
    fireEvent.click(screen.getByTestId('order-detail-receipt'));
    expect(onReceipt).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('record-tabs-tab-json'));
    expect(screen.getByTestId('order-detail-actions')).toBe(actions);
    expect(isHidden(actions)).toBe(true);
    expect(screen.getByText('"billing":')).toBeTruthy();
  });

  it('(f) shows the first tab when the selected tab is removed', () => {
    const view: RecordTab = { value: 'view', label: 'View', content: <Text>V</Text> };
    const edit: RecordTab = { value: 'edit', label: 'Edit', content: <Text>E</Text> };
    const { rerender } = render(<RecordTabs tabs={[view, edit]} json={order} initialTab="edit" />);
    expect(selected()).toBe('Edit');
    rerender(<RecordTabs tabs={[view]} json={order} initialTab="edit" />);
    expect(selected()).toBe('View');
    expect(isHidden(screen.getByText('V'))).toBe(false);
    expect(isHidden(screen.getByTestId('record-tabs-json'))).toBe(true);
  });

  it('(g) draws v2\'s underlined text tabs: a bordered transparent row, the selected tab underlined in primary', () => {
    render(<RecordTabs json={order} tabs={[{ value: 'view', label: 'View', content: <Text>view body</Text> }]} />);
    const row = ownClassName(screen.getByRole('tablist')).split(' ');
    expect(row).toContain('border-b');
    expect(row).toContain('border-border');
    expect(row).toContain('bg-transparent');
    expect(row).not.toContain('bg-muted');
    expect(row).not.toContain('rounded-md');

    const view = screen.getByTestId('record-tabs-tab-view');
    const json = screen.getByTestId('record-tabs-tab-json');
    const viewClasses = ownClassName(view).split(' ');
    expect(viewClasses).toContain('border-b-2');
    expect(viewClasses).toContain('border-primary');
    expect(viewClasses).toContain('bg-transparent');
    expect(viewClasses).not.toContain('bg-background');
    expect(viewClasses).not.toContain('shadow-sm');
    expect(viewClasses).not.toContain('border-transparent');
    expect(ownClassName(json)).toContain('border-transparent');
    expect(ownClassName(json)).not.toContain('border-primary');

    fireEvent.click(json);
    const selectedJson = ownClassName(json);
    const inactiveView = ownClassName(view);
    expect(selectedJson).toContain('border-primary');
    expect(selectedJson).not.toContain('border-transparent');
    expect(inactiveView).toContain('border-transparent');
    expect(inactiveView).not.toContain('border-primary');
  });

  it('(h) insets the tab row and the JSON tab by 16 px by default', () => {
    render(<RecordTabs json={order} tabs={[{ value: 'view', label: 'View', content: <Text>view body</Text> }]} />);
    const row = ownClassName(screen.getByRole('tablist')).split(' ');
    expect([...row].sort()).toEqual([...INSET_ROW].sort());
    const node = screen.getByTestId('record-tabs-json');
    const fiber = findFiber(node, (fiber) => typeof fiber.memoizedProps?.contentContainerClassName === 'string');
    expect(fiber?.memoizedProps?.contentContainerClassName).toBe('p-4');
  });

  it('(i) inset={false} runs the tab row the full width and the JSON tab without side padding', () => {
    render(<RecordTabs json={order} inset={false} tabs={[{ value: 'view', label: 'View', content: <Text>view body</Text> }]} />);
    const row = ownClassName(screen.getByRole('tablist')).split(' ');
    expect([...row].sort()).toEqual([...FLUSH_ROW].sort());
    const node = screen.getByTestId('record-tabs-json');
    const fiber = findFiber(node, (fiber) => typeof fiber.memoizedProps?.contentContainerClassName === 'string');
    expect(fiber?.memoizedProps?.contentContainerClassName).toBe('py-4');
  });

  it('(j) draws no title row without title or onClose', () => {
    render(<RecordTabs json={order} tabs={[]} />);
    expect(screen.queryByTestId('record-tabs-header')).toBeNull();
  });

  it('(k) draws the title above the tab row, and keeps it on the JSON tab', () => {
    render(<RecordTabs title="Order #35895" json={order} tabs={[{ value: 'view', label: 'View', content: <Text>V</Text> }]} />);
    const header = screen.getByTestId('record-tabs-header');
    const title = screen.getByTestId('record-tabs-title');
    expect(title.textContent).toBe('Order #35895');
    expect(header.compareDocumentPosition(screen.getByRole('tablist')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(header.closest('[role="tabpanel"]')).toBeNull();
    fireEvent.click(screen.getByTestId('record-tabs-tab-json'));
    expect(document.body.contains(title)).toBe(true);
    expect(title.closest('[role="tabpanel"]')).toBeNull();
    expect(screen.queryByTestId('record-tabs-close')).toBeNull();
  });

  it('(l) draws the ✕ with onClose and calls it on press', () => {
    const onClose = vi.fn();
    render(<RecordTabs title="Order #35895" onClose={onClose} json={order} tabs={[]} />);
    const close = screen.getByTestId('record-tabs-close');
    expect(close.getAttribute('aria-label')).toBe('Close');
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the title close holds a square min-target band', () => {
    render(<RecordTabs title="Order #35895" onClose={vi.fn()} json={order} tabs={[]} />);
    const band = within(screen.getByTestId('record-tabs-close')).getByTestId('min-target-band');
    const style = (band.firstElementChild as HTMLElement).style;
    expect(style.minHeight).toBe('44px');
    expect(style.minWidth).toBe('44px');
  });

  it('(hh1) under a coarse pointer the close slot is the band tall, so the tab row starts below the band', () => {
    render(<RecordTabs title="Order #35895" onClose={vi.fn()} json={order} tabs={[]} />);
    const slot = screen.getByTestId('record-tabs-close-slot');
    expect(slot.style.minHeight).toBe('44px');
    expect(slot.contains(screen.getByTestId('record-tabs-close'))).toBe(true);
  });

  it('(hh1s) at Spacious the close slot follows the control token, 52 px', () => {
    render(
      <ScaleProvider scale="spacious">
        <RecordTabs title="Order #35895" onClose={vi.fn()} json={order} tabs={[]} />
      </ScaleProvider>
    );
    expect(screen.getByTestId('record-tabs-close-slot').style.minHeight).toBe('52px');
  });

  it('(hh2) under a fine pointer the close slot reserves no height', () => {
    finePointer();
    render(<RecordTabs title="Order #35895" onClose={vi.fn()} json={order} tabs={[]} />);
    expect(screen.getByTestId('record-tabs-close-slot').style.minHeight).toBe('');
    expect(screen.queryByTestId('min-target-band')).toBeNull();
  });

  it('(hh3) a title without onClose draws no close slot', () => {
    render(<RecordTabs title="Order #35895" json={order} tabs={[]} />);
    expect(screen.queryByTestId('record-tabs-close-slot')).toBeNull();
  });

  it('(m) onClose alone draws the row with only the ✕', () => {
    render(<RecordTabs onClose={vi.fn()} json={order} tabs={[]} />);
    expect(screen.getByTestId('record-tabs-header').contains(screen.getByTestId('record-tabs-close'))).toBe(true);
    expect(screen.queryByTestId('record-tabs-title')).toBeNull();
  });

  it('(n) insets the title row by 16 px like the tab row, and inset={false} runs it flush', () => {
    const { rerender } = render(<RecordTabs title="Order #35895" json={order} tabs={[]} />);
    expect(ownClassName(screen.getByTestId('record-tabs-header')).split(' ')).toContain('mx-4');
    rerender(<RecordTabs title="Order #35895" json={order} tabs={[]} inset={false} />);
    expect(ownClassName(screen.getByTestId('record-tabs-header')).split(' ')).not.toContain('mx-4');
  });
});
