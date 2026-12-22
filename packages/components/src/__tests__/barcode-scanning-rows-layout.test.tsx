import * as React from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { TraceAnalysis } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { BarcodeScanningSettings } from '../settings/barcode-scanning-settings';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), Pressable: withClass(rn.Pressable) };
});

const values = { threshold: 24, minChars: 8, prefix: '', suffix: '' };
const device = { available: true, connected: false, connectedDeviceKey: null, connect: vi.fn(), disconnect: vi.fn() };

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

describe('BarcodeScanningSettings field marks', () => {
  const markId = /^settings-barcode-.*-(saved|failed)$/;

  it('(M1) omitting fieldMark or passing null leaves every row unmarked', () => {
    const { rerender } = render(<BarcodeScanningSettings values={values} onChange={vi.fn()} />);
    expect(screen.queryAllByTestId(markId)).toHaveLength(0);
    expect(screen.queryByText(/^(Saved|Not saved)$/)).toBeNull();
    rerender(<BarcodeScanningSettings values={values} onChange={vi.fn()} fieldMark={null} />);
    expect(screen.queryAllByTestId(markId)).toHaveLength(0);
    expect(screen.queryByText(/^(Saved|Not saved)$/)).toBeNull();
  });

  it.each([
    ['M2', 'saved', 'Saved', 'text-success'],
    ['M3', 'failed', 'Not saved', 'text-destructive'],
  ] as const)('(%s) shows the %s mark only under the matching label', (_, outcome, copy, colour) => {
    for (const [field, id, label] of [
      ['threshold', 'threshold', 'Barcode Average Time Input Threshold (ms)'],
      ['minChars', 'min-chars', 'Barcode Minimum Length'],
      ['prefix', 'prefix', 'Barcode Scanner Prefix'],
      ['suffix', 'suffix', 'Barcode Scanner Suffix'],
    ] as const) {
      render(<BarcodeScanningSettings values={values} onChange={vi.fn()} fieldMark={{ field, outcome }} />);
      const mark = screen.getByTestId(`settings-barcode-${id}-${outcome}`);
      expect(screen.getAllByTestId(markId)).toHaveLength(1);
      expect(screen.getByText(label).parentElement?.contains(mark)).toBe(true);
      expect(screen.getByTestId(`settings-barcode-${id}`).getAttribute('aria-label')).toBe(label);
      const text = screen.getByText(copy);
      expect(mark.contains(text)).toBe(true);
      expect(text.getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['text-xs', colour]));
      const icon = mark.querySelector('svg');
      expect(icon?.getAttribute('class')?.split(' ')).toContain(colour);
      expect(icon?.getAttribute('width')).toBe('14');
      cleanup();
    }
  });

  it('(M4) moves the mark from threshold to prefix', () => {
    const { rerender } = render(<BarcodeScanningSettings values={values} onChange={vi.fn()}
      fieldMark={{ field: 'threshold', outcome: 'saved' }} />);
    expect(screen.getByTestId('settings-barcode-threshold-saved')).toBeTruthy();
    rerender(<BarcodeScanningSettings values={values} onChange={vi.fn()}
      fieldMark={{ field: 'prefix', outcome: 'saved' }} />);
    expect(screen.getAllByTestId(markId)).toHaveLength(1);
    const mark = screen.getByTestId('settings-barcode-prefix-saved');
    expect(screen.getByText('Barcode Scanner Prefix').parentElement?.contains(mark)).toBe(true);
  });

  it('(M5) anchors the mark out of flow immediately after the unchanged label and keeps the field classes', () => {
    const { rerender } = render(<BarcodeScanningSettings values={values} onChange={vi.fn()} />);
    const label = 'Barcode Scanner Prefix';
    const labelClasses = screen.getByText(label).getAttribute('data-class');
    const field = screen.getByTestId('settings-barcode-prefix').parentElement?.closest('[data-class~="h-11"]');
    const fieldClasses = field?.getAttribute('data-class');
    expect(fieldClasses).toBeTruthy();
    rerender(<BarcodeScanningSettings values={values} onChange={vi.fn()}
      fieldMark={{ field: 'prefix', outcome: 'saved' }} />);
    const markedLabel = screen.getByText(label);
    expect(markedLabel.getAttribute('data-class')).toBe(labelClasses);
    const markedField = screen.getByTestId('settings-barcode-prefix').parentElement?.closest('[data-class~="h-11"]');
    expect(markedField?.getAttribute('data-class')).toBe(fieldClasses);
    const mark = screen.getByTestId('settings-barcode-prefix-saved');
    const anchor = markedLabel.nextElementSibling;
    expect(anchor?.getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['h-0', 'self-start', 'overflow-visible']));
    expect(mark.parentElement?.parentElement).toBe(anchor);
    expect(mark.parentElement?.getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['absolute', 'left-0', 'top-0']));
    expect(mark.getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['h-5', 'flex-row', 'items-center', 'gap-1']));
  });
});

describe('BarcodeScanningSettings row layout', () => {
  it('(BR1) each Scanning label is regular weight in a fixed lg column', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} />);
    for (const label of ['Barcode Average Time Input Threshold (ms)', 'Barcode Minimum Length',
      'Barcode Scanner Prefix', 'Barcode Scanner Suffix']) {
      const element = screen.getByText(label);
      const tokens = element.getAttribute('data-class')?.split(' ');
      expect(tokens).toContain('font-normal');
      expect(tokens).not.toContain('font-medium');
      const column = element.parentElement?.getAttribute('data-class')?.split(' ');
      expect(column).toEqual(expect.arrayContaining(['flex-1', 'lg:w-72', 'lg:flex-none']));
      expect(column).not.toContain('md:w-72');
      expect(column).not.toContain('md:flex-none');
    }
  });

  it('(BR2) each Scanning field is w-28 on a phone and lg:w-80 wide', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} />);
    for (const id of ['threshold', 'min-chars', 'prefix', 'suffix']) {
      const root = screen.getByTestId(`settings-barcode-${id}`).parentElement?.closest('[data-class~="h-11"]');
      const tokens = root?.getAttribute('data-class')?.split(' ');
      expect(tokens).toEqual(expect.arrayContaining(['h-11', 'w-28', 'lg:w-80']));
      expect(tokens).not.toContain('md:w-80');
    }
  });

  it('(BR3) the Sound switch rows use the fixed label column', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} sound={{
      values: { enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true },
      onChange: vi.fn(), onTest: vi.fn(),
    }} />);
    for (const label of ['Play a sound on scan', 'Success sound', 'Failure sound', 'Failure vibration']) {
      const element = screen.getByText(label);
      const tokens = element.getAttribute('data-class')?.split(' ');
      expect(tokens).toContain('font-normal');
      expect(tokens).not.toContain('font-medium');
      const column = element.parentElement?.getAttribute('data-class')?.split(' ');
      expect(column).toEqual(expect.arrayContaining(['flex-1', 'lg:w-72', 'lg:flex-none']));
      if (label === 'Play a sound on scan') {
        expect(column).not.toContain('pl-4');
      } else {
        expect(column).toContain('pl-4');
      }
    }
  });

  it("(BR-INK) the sound theme option labels are muted, medium weight, as v2's RadioGroupOption Label", () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} sound={{
      values: { enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true },
      onChange: vi.fn(), onTest: vi.fn(),
    }} />);
    for (const label of ['Classic', 'Checkout', 'Soft']) {
      const tokens = screen.getByText(label, { exact: true }).getAttribute('data-class')?.split(' ');
      expect(tokens).toContain('text-muted-foreground');
      expect(tokens).toContain('text-sm');
      expect(tokens).toContain('font-medium');
      expect(tokens).not.toContain('text-foreground');
    }
  });

  it('(BR4) Direct connection: label in the column, None in the field column, link trigger', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} inputSources={{
      profiles: [], controls: { hid: device, serial: device }, onRemove: vi.fn(),
    }} />);
    const label = screen.getByText('Direct connection');
    expect(label.getAttribute('data-class')?.split(' ')).toContain('font-normal');
    const column = label.parentElement?.getAttribute('data-class')?.split(' ');
    expect(column).toEqual(expect.arrayContaining(['flex-none', 'sm:flex-1', 'lg:w-72', 'lg:flex-none']));
    const row = label.parentElement?.parentElement?.getAttribute('data-class')?.split(' ');
    expect(row).toEqual(expect.arrayContaining(['flex-col', 'items-start', 'sm:flex-row', 'sm:items-center']));
    const none = screen.getByTestId('scanner-direct-none');
    expect((none.getAttribute('data-class') ?? '').split(' ')).not.toContain('hidden');
    expect(none.parentElement?.getAttribute('data-class')?.split(' ')).toContain('flex-wrap');
    expect(none.textContent).toBe('None');
    const trigger = screen.getByTestId('scanner-advanced-trigger');
    expect(trigger.parentElement?.closest('[data-class~="lg:flex-1"]')).toBeTruthy();
    expect(trigger.getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['h-11', 'px-0', 'sm:ml-auto']));
    const text = within(trigger).getByText('Connect a scanner directly (advanced)').getAttribute('data-class')?.split(' ');
    expect(text).toContain('text-primary');
    expect(text).not.toContain('text-foreground');
  });

  it('(BR5) Direct connection with a saved scanner draws no None', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} inputSources={{
      profiles: [{
        deviceKey: 'hid:1:2', name: 'Desk', connectionType: 'hid-pos', deviceName: '',
        vendorId: 1, productId: 2, createdAt: '2026-12-17T00:00:00.000Z',
      }],
      controls: { hid: device, serial: device }, onRemove: vi.fn(),
    }} />);
    expect(screen.queryByTestId('scanner-direct-none')).toBeNull();
    expect(screen.getByTestId('scanner-advanced-trigger')).toBeDefined();
  });

  it("(BR6) Sound sub-rows are indented and Volume's slider sits in the field column", () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} sound={{
      values: { enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true },
      onChange: vi.fn(), onTest: vi.fn(),
    }} />);
    const theme = screen.getByText('Sound theme').getAttribute('data-class')?.split(' ');
    expect(theme).toContain('pl-4');
    expect(theme).not.toContain('pl-8');
    const column = screen.getByText('Volume').parentElement;
    const tokens = column?.getAttribute('data-class')?.split(' ');
    expect(tokens).toEqual(expect.arrayContaining(['flex-none', 'pl-4', 'sm:flex-1', 'lg:w-72', 'lg:flex-none']));
    expect(tokens).not.toContain('flex-1');
    const wrapper = screen.getByTestId('barcode-sound-volume').parentElement?.closest('[data-class~="lg:max-w-80"]');
    expect(wrapper?.getAttribute('data-class')?.split(' ')).toContain('flex-1');
    const action = wrapper?.parentElement;
    expect(action?.getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['flex-1', 'flex-row']));
    expect(action).toBe(column?.nextElementSibling);
  });

  it("(BR7) a saved scanner row and the Sound theme rows keep v2's inset; the registered hint has none", () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} sound={{
      values: { enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true },
      onChange: vi.fn(), onTest: vi.fn(),
    }} inputSources={{
      profiles: [{
        deviceKey: 'hid:1:2', name: 'Desk', connectionType: 'hid-pos', deviceName: '',
        vendorId: 1, productId: 2, createdAt: '2026-12-17T00:00:00.000Z',
      }],
      controls: { hid: device, serial: device }, onRemove: vi.fn(),
    }} />);
    const profile = screen.getByTestId('scanner-profile-hid:1:2').getAttribute('data-class')?.split(' ');
    expect(profile).toContain('py-3');
    expect(profile).not.toContain('px-4');
    const hint = screen.getByTestId('scanner-registered-hint').getAttribute('data-class')?.split(' ');
    expect(hint).not.toContain('py-3');
    expect(hint).not.toContain('px-4');
    const label = screen.getByText('Sound theme').getAttribute('data-class')?.split(' ');
    expect(label).toContain('pl-4');
    expect(label).not.toContain('px-4');
    for (const theme of ['classic', 'checkout', 'soft']) {
      const row = screen.getByTestId(`barcode-sound-theme-${theme}-row`);
      const tokens = row.getAttribute('data-class')?.split(' ');
      expect(tokens).toEqual(expect.arrayContaining(['flex-row', 'items-center', 'min-h-11', 'gap-2', 'pl-4']));
      expect(tokens).not.toContain('px-4');
      expect(tokens).not.toContain('py-3');
    }
  });

  it('(BR-INLINE) each sound theme row puts its description inline after the label', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} sound={{
      values: { enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true },
      onChange: vi.fn(), onTest: vi.fn(),
    }} />);
    for (const [theme, label] of [['classic', 'Classic'], ['checkout', 'Checkout'], ['soft', 'Soft']] as const) {
      const row = screen.getByTestId(`barcode-sound-theme-${theme}-row`);
      const description = screen.getByTestId(`barcode-sound-theme-${theme}-description`);
      expect(description.parentElement).toBe(row);
      expect(description.getAttribute('data-class')?.split(' ')).toContain('flex-1');
      expect(row.contains(description.closest('[data-class~="gap-0.5"]'))).toBe(false);
      expect(row.children).toHaveLength(5);
      expect(row.children[0]!.contains(screen.getByTestId(`barcode-sound-theme-${theme}`))).toBe(true);
      expect(row.children[1]).toBe(within(row).getByText(label));
      expect(row.children[2]).toBe(description);
      expect(row.children[3]).toBe(screen.getByTestId(`barcode-sound-preview-success-${theme}`));
      expect(row.children[4]).toBe(screen.getByTestId(`barcode-sound-preview-failure-${theme}`));
    }
  });

  it('(W1, W2) caps each sound theme row at 336 px only at lg and wider', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} sound={{
      values: { enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true },
      onChange: vi.fn(), onTest: vi.fn(),
    }} />);
    for (const theme of ['classic', 'checkout', 'soft']) {
      const row = screen.getByTestId(`barcode-sound-theme-${theme}-row`);
      const tokens = row.getAttribute('data-class')?.split(' ');
      expect(tokens?.filter((token) => token.includes('max-w-'))).toEqual(['lg:max-w-[336px]']);
    }
  });

  it('(BR8) Scanning, Sound and Scanner rows use the flat spacing and Scanning uses the section size', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()}
      sound={{
        values: { enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true },
        onChange: vi.fn(), onTest: vi.fn(),
      }}
      inputSources={{
        profiles: [], controls: { hid: device, serial: device }, onRemove: vi.fn(),
      }} />);
    for (const label of [
      'Barcode Average Time Input Threshold (ms)', 'Barcode Minimum Length', 'Barcode Scanner Prefix',
      'Barcode Scanner Suffix', 'Play a sound on scan', 'Success sound', 'Failure sound', 'Failure vibration',
      'Direct connection',
    ]) {
      const row = screen.getByText(label).parentElement?.parentElement?.getAttribute('data-class')?.split(' ');
      expect(row).toContain('min-h-11');
      expect(row).toContain('py-1');
      expect(row).not.toContain('py-3');
    }
    const title = screen.getByText('Scanning').getAttribute('data-class')?.split(' ');
    expect(title).toContain('text-base');
    expect(title).not.toContain('text-sm');
  });

  it("(BR9) every row key is regular weight in muted ink, as v2's PropertyRow key", async () => {
    await React.act(async () => {
      render(<BarcodeScanningSettings values={values} onChange={vi.fn()} sound={{
        values: { enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true },
        onChange: vi.fn(), onTest: vi.fn(),
      }} inputSources={{
        profiles: [], controls: { hid: device, serial: device }, onRemove: vi.fn(),
      }} />);
    });
    for (const label of [
      'Barcode Average Time Input Threshold (ms)', 'Barcode Minimum Length', 'Barcode Scanner Prefix',
      'Barcode Scanner Suffix', 'Play a sound on scan', 'Sound theme', 'Volume', 'Success sound',
      'Failure sound', 'Failure vibration', 'Direct connection',
    ]) {
      const tokens = screen.getByText(label, { exact: true }).getAttribute('data-class')?.split(' ');
      expect(tokens).toContain('text-muted-foreground');
      expect(tokens).toContain('font-normal');
      expect(tokens).not.toContain('text-foreground');
      expect(tokens).not.toContain('font-medium');
    }
  });

  it("(BR10) under a fine pointer the Scanner lines sit in v2's gap-2 pt-1 stack, with no padding of their own", async () => {
    finePointer();
    await React.act(async () => {
      render(<BarcodeScanningSettings values={values} onChange={vi.fn()} inputSources={{
        profiles: [], controls: { hid: device, serial: device }, onRemove: vi.fn(), onOpenGuide: vi.fn(),
      }} />);
    });
    const noSetup = screen.getByTestId('scanner-no-setup-needed');
    const stack = noSetup.parentElement!;
    expect(stack.getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['gap-2', 'pt-1']));
    expect(noSetup.getAttribute('data-class')?.split(' ')).not.toContain('py-3');
    const list = screen.getByTestId('scanner-device-list');
    expect(list.parentElement).toBe(stack);
    expect(list.children.length).toBe(0);
    const guide = screen.getByTestId('scanner-setup-guide-link');
    const tokens = guide.getAttribute('data-class')?.split(' ');
    expect(tokens).toEqual(expect.arrayContaining(['h-auto', 'py-0', 'px-0', 'self-start']));
    expect(tokens).not.toContain('h-11');
    expect(guide.parentElement).toBe(stack);
    const row = screen.getByText('Direct connection').parentElement?.parentElement;
    expect(stack.contains(row!)).toBe(true);
    const children = Array.from(stack.children);
    expect(children.indexOf(noSetup)).toBeLessThan(children.indexOf(list));
    expect(children.indexOf(list)).toBeLessThan(children.indexOf(guide));
  });

  it('(BR10c) under a coarse pointer the setup guide link keeps a 44 px h-11 box', async () => {
    await React.act(async () => {
      render(<BarcodeScanningSettings values={values} onChange={vi.fn()} inputSources={{
        profiles: [], controls: { hid: device, serial: device }, onRemove: vi.fn(), onOpenGuide: vi.fn(),
      }} />);
    });
    const guide = screen.getByTestId('scanner-setup-guide-link');
    const tokens = guide.getAttribute('data-class')?.split(' ');
    expect(tokens).toEqual(expect.arrayContaining(['h-11', 'self-start', 'px-0']));
    expect(tokens).not.toContain('h-auto');
    expect(tokens).not.toContain('py-0');
    expect(guide.parentElement).toBe(screen.getByTestId('scanner-no-setup-needed').parentElement);
  });

  it('(BR11) saved scanners sit in the always-drawn list and the hint follows it in the stack', async () => {
    await React.act(async () => {
      render(<BarcodeScanningSettings values={values} onChange={vi.fn()} inputSources={{
        profiles: [{
          deviceKey: 'hid:1:2', name: 'Desk', connectionType: 'hid-pos', deviceName: '',
          vendorId: 1, productId: 2, createdAt: '2026-12-17T00:00:00.000Z',
        }],
        controls: { hid: device, serial: device }, onRemove: vi.fn(), onOpenGuide: vi.fn(),
      }} />);
    });
    const list = screen.getByTestId('scanner-device-list');
    expect(list.contains(screen.getByTestId('scanner-profile-hid:1:2'))).toBe(true);
    const hint = screen.getByTestId('scanner-registered-hint');
    expect(hint.parentElement).toBe(list.parentElement);
    expect(hint.previousElementSibling).toBe(list);
  });
});

describe('BarcodeScanningSettings flat sections', () => {
  const scan: TraceAnalysis = {
    raw: '0123', code: '0123', avgGapMs: 9, gaps: [0, 9, 9, 9, 9],
    detectedAsScan: true, tooShort: true, nearMiss: false, leadingSymbol: null,
    trailingEnter: true, shiftMangled: false,
    // A suggestion's Notice draws its own card.
    suggestions: [],
  };

  const renderSections = () => render(
    <BarcodeScanningSettings values={values} onChange={vi.fn()}
      sound={{
        values: { enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true },
        onChange: vi.fn(), onTest: vi.fn(),
      }}
      inputSources={{
        profiles: [], controls: { hid: device, serial: device }, onRemove: vi.fn(), onOpenGuide: vi.fn(),
      }}
      test={{
        analysis: scan, keys: ['0', '1', '2', '3', 'Enter'], history: [scan], onOpenTroubleshooting: vi.fn(),
      }} />,
  );

  it('(BF1) draws no section cards', () => {
    const { container } = renderSections();
    expect(container.querySelector('[data-class~="rounded-lg"][data-class~="bg-card"]:not([data-testid^="barcode-test-history-"])')).toBeNull();
  });

  it('(BF2) draws a divider above every section after Scanning', () => {
    renderSections();
    for (const id of ['barcode-sound', 'barcode-input-sources', 'barcode-test']) {
      const tokens = screen.getByTestId(id).getAttribute('data-class')?.split(' ');
      expect(tokens).toEqual(expect.arrayContaining(['mt-1', 'border-t', 'border-border', 'pt-4']));
      expect(tokens).not.toContain('pt-2');
      expect((screen.getByTestId(id).children[0]!.getAttribute('data-class') ?? '').split(' ')).not.toContain('py-2');
    }
    expect((screen.getByText('Scanning').parentElement!.getAttribute('data-class') ?? '').split(' ')).not.toContain('py-2');
    const scanning = screen.getByText('Scanning').closest('[data-class~="gap-1"]');
    expect(scanning).toBeTruthy();
    expect(scanning?.getAttribute('data-class')?.split(' ')).not.toContain('border-t');
  });

  it('(BF3) draws the no-setup message as a subheading', () => {
    renderSections();
    const tokens = screen.getByTestId('scanner-no-setup-needed').getAttribute('data-class')?.split(' ');
    expect(tokens).toEqual(expect.arrayContaining(['font-medium', 'text-foreground']));
    expect(tokens).not.toContain('text-muted-foreground');
  });

  it('(BF4) aligns test results, the no-setup message and help links with the section titles', () => {
    renderSections();
    for (const element of [
      screen.getByTestId('barcode-test-verdict'),
      screen.getByTestId('barcode-test-chart'),
      screen.getByTestId('barcode-test-history'),
      screen.getByTestId('scanner-no-setup-needed'),
      screen.getByTestId('scanner-setup-guide-link').parentElement,
      screen.getByTestId('barcode-test-troubleshooting-link').parentElement,
    ]) {
      const tokens = element?.getAttribute('data-class')?.split(' ');
      expect(tokens).not.toContain('px-4');
      expect(tokens).not.toContain('p-4');
    }
  });

  it('(BF5) draws the scan headline and Recent attempts as subheadings, the headline in a min-h-9 row (v2 test-panel.tsx:228-232, :299)', () => {
    renderSections();
    const headline = screen.getByTestId('barcode-test-headline');
    const headlineTokens = headline.getAttribute('data-class')?.split(' ');
    expect(headlineTokens).toEqual(expect.arrayContaining(['text-base', 'font-medium', 'text-foreground', 'flex-1']));
    expect(headlineTokens).not.toContain('text-sm');

    const rowTokens = headline.parentElement?.getAttribute('data-class')?.split(' ');
    expect(rowTokens).toEqual(expect.arrayContaining(['min-h-9', 'items-center']));

    const recentTokens = screen.getByText('Recent attempts').getAttribute('data-class')?.split(' ');
    expect(recentTokens).toEqual(expect.arrayContaining(['text-base', 'font-medium', 'text-foreground']));
    expect(recentTokens).not.toContain('text-sm');
  });

  it('(BF6) a long unbroken code may shrink and break in the headline, and the check icon keeps its width', () => {
    const code = '1234567890123456789012345678901234567890';
    render(
      <BarcodeScanningSettings values={values} onChange={vi.fn()}
        sound={{
          values: { enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true },
          onChange: vi.fn(), onTest: vi.fn(),
        }}
        inputSources={{
          profiles: [], controls: { hid: device, serial: device }, onRemove: vi.fn(), onOpenGuide: vi.fn(),
        }}
        test={{
          analysis: { ...scan, code, raw: code }, keys: ['0', '1', '2', '3', 'Enter'], history: [scan], onOpenTroubleshooting: vi.fn(),
        }} />,
    );
    const headline = screen.getByTestId('barcode-test-headline');
    const headlineTokens = headline.getAttribute('data-class')?.split(' ');
    expect(headlineTokens).toEqual(expect.arrayContaining(['min-w-0', 'flex-1', 'wrap-anywhere']));
    const iconTokens = headline.parentElement?.firstElementChild?.getAttribute('class')?.split(' ');
    expect(iconTokens).toContain('shrink-0');
  });

  it('(BF7) ranks the no-setup hint and the unlisted-scanner line as v2 subheadings (input-sources.tsx:333, :464)', () => {
    render(<>
      <BarcodeScanningSettings values={values} onChange={vi.fn()} inputSources={{
        profiles: [], controls: { hid: device, serial: { ...device, available: true } },
        onRemove: vi.fn(), onOpenGuide: vi.fn(), onAddProfile: vi.fn(),
      }} />
      <PortalHost />
    </>);
    fireEvent.click(screen.getByTestId('scanner-advanced-trigger'));
    for (const element of [
      screen.getByTestId('scanner-no-setup-needed'),
      screen.getByText('My scanner isn’t in the list'),
    ]) {
      const tokens = element.getAttribute('data-class')?.split(' ');
      expect(tokens).toEqual(expect.arrayContaining(['text-base', 'font-medium', 'text-foreground']));
      expect(tokens).not.toContain('text-sm');
    }
  });

  it('(BF8) draws the scan detail as v2 help and the check icon at 18 px (test-panel.tsx:229, :234)', () => {
    renderSections();
    const tokens = screen.getByTestId('barcode-test-detail').getAttribute('data-class')?.split(' ');
    expect(tokens).toEqual(expect.arrayContaining(['text-xs', 'text-muted-foreground']));
    expect(tokens).not.toContain('text-sm');
    const icon = screen.getByTestId('barcode-test-headline').previousElementSibling;
    expect(icon?.getAttribute('width')).toBe('18');
  });

  it('(BF9) draws the single-key and typing verdicts as v2 key text (test-panel.tsx:244)', () => {
    for (const avgGapMs of [Infinity, 180]) {
      render(<BarcodeScanningSettings values={values} onChange={vi.fn()} test={{
        analysis: { ...scan, detectedAsScan: false, avgGapMs },
      }} />);
      const tokens = screen.getByTestId('barcode-test-headline').getAttribute('data-class')?.split(' ');
      expect(tokens).toEqual(expect.arrayContaining(['text-sm', 'text-muted-foreground']));
      cleanup();
    }
  });

  const history = [{ ...scan, tooShort: false }, scan, { ...scan, detectedAsScan: false, tooShort: false }];

  it('(RA1) spaces recent attempts 4 px apart and gives each card 12 px of padding', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} test={{ analysis: scan, history }} />);
    const list = screen.getByTestId('barcode-test-history').getAttribute('data-class')?.split(' ');
    expect(list).toContain('gap-1');
    expect(list).not.toContain('gap-2');
    for (const index of history.keys()) {
      const row = screen.getByTestId(`barcode-test-history-${index}`).getAttribute('data-class')?.split(' ');
      expect(row).toEqual(expect.arrayContaining(['rounded-lg', 'bg-card', 'p-3']));
      expect(row).not.toContain('rounded-md');
      expect(row).not.toContain('py-2');
    }
  });

  it('(RA2) shows scan, too short and typing results in 20 px pills with tinted or muted backgrounds', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} test={{ analysis: scan, history }} />);
    for (const [index, ground, text] of [
      [0, 'bg-success/15', 'text-foreground'],
      [1, 'bg-warning/15', 'text-foreground'],
      [2, 'bg-muted', 'text-muted-foreground'],
    ] as const) {
      const pill = screen.getByTestId(`barcode-test-history-${index}-result`);
      const tokens = pill.getAttribute('data-class')?.split(' ');
      expect(tokens).toEqual(expect.arrayContaining([ground, 'h-5']));
      expect(tokens).not.toContain('bg-success');
      expect(tokens).not.toContain('bg-warning');
      expect(pill.firstElementChild?.getAttribute('data-class')?.split(' ')).toContain(text);
    }
  });
});
