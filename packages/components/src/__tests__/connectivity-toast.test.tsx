import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AccessibilityInfo, Platform } from 'react-native';
import { I18nProvider } from '../i18n';
import { ConnectivityToast } from '../shell/connectivity-toast';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text) };
});

const DESCRIPTION = 'Nothing to do — keep selling. Changes send automatically when the connection returns.';
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const toast = () => screen.queryByTestId('connectivity-toast');
const classes = (el: Element) => (el.getAttribute('data-class') ?? '').split(' ');

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); cleanup(); });

describe('ConnectivityToast', () => {
  it('(c1) translates both parts of the offline warning', () => {
    const fr = { 'connectivity_toast.offline': 'Appareil hors ligne', 'connectivity_toast.description': 'Continuez à vendre.' };
    const { rerender } = render(<ConnectivityToast state="online" />, {
      wrapper: ({ children }) => <I18nProvider locale="fr" resources={{ fr }}>{children}</I18nProvider>,
    });
    rerender(<ConnectivityToast state="offline" />);
    advance(5_000);
    expect(toast()?.textContent).toContain('Appareil hors ligne');
    expect(toast()?.textContent).toContain('Continuez à vendre.');
  });

  it('(c5) announces the translated warning once and hides it on time across provider rerenders', () => {
    const os = Platform.OS;
    Object.assign(Platform, { OS: 'ios' });
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    try {
      const fr = { 'connectivity_toast.offline': 'Appareil hors ligne', 'connectivity_toast.description': 'Continuez à vendre.' };
      const { rerender } = render(<ConnectivityToast state="online" />, {
        wrapper: ({ children }) => <I18nProvider locale="fr" resources={{ fr }}>{children}</I18nProvider>,
      });
      rerender(<ConnectivityToast state="offline" />);
      advance(5_000);
      expect(toast()).not.toBeNull();
      advance(3_000);
      rerender(<ConnectivityToast state="offline" />);
      advance(1_000);
      expect(toast()).toBeNull();
      expect(announce.mock.calls).toEqual([['Appareil hors ligne Continuez à vendre.']]);
    } finally {
      announce.mockRestore();
      Object.assign(Platform, { OS: os });
    }
  });

  it("(c6) offline draws v2's amber card: one triangle glyph, warning ink, compact padding", () => {
    const { rerender } = render(<ConnectivityToast state="online" />);
    rerender(<ConnectivityToast state="offline" />);
    advance(5_000);
    const card = screen.getByTestId('connectivity-toast');
    expect(card.querySelectorAll('svg')).toHaveLength(1);
    expect(card.querySelector('svg')?.getAttribute('width')).toBe('16');
    expect(classes(card)).toEqual(
      expect.arrayContaining(['bg-warning-bg', 'border-warning/45', 'max-w-[356px]', 'p-4', 'pr-8', 'pl-[13px]', 'gap-2.5']),
    );
    for (const token of ['p-6', 'bg-background', 'gap-4', 'max-w-sm', 'gap-3']) expect(classes(card)).not.toContain(token);
    expect(classes(screen.getByText('Device went offline'))).toContain('text-warning-text');
    expect(classes(screen.getByText('Device went offline'))).toContain('font-medium');
    expect(classes(screen.getByText('Device went offline'))).not.toContain('font-semibold');
    expect(classes(screen.getByText(DESCRIPTION))).toContain('text-warning-text');
    expect(classes(screen.getByText('✕'))).toContain('text-warning-text');
    expect(card.querySelector('[data-class~="bg-warning/15"]')).toBeNull();
  });

  it('(c7) degraded draws the same amber card and glyph', () => {
    const { rerender } = render(<ConnectivityToast state="online" />);
    rerender(<ConnectivityToast state="degraded" />);
    advance(5_000);
    const card = screen.getByTestId('connectivity-toast');
    expect(card.querySelectorAll('svg')).toHaveLength(1);
    expect(classes(card)).toContain('bg-warning-bg');
    expect(classes(card)).toContain('max-w-[356px]');
    expect(classes(card)).toContain('gap-2.5');
    expect(classes(card)).toContain('pl-[13px]');
    expect(classes(card)).not.toContain('gap-3');
    expect(classes(screen.getByText('Website is unreachable'))).toContain('text-warning-text');
    expect(classes(screen.getByText('Website is unreachable'))).toContain('font-medium');
  });

  it('(c8) online keeps the success wash and draws no glyph, with the compact padding', () => {
    const { rerender } = render(<ConnectivityToast state="online" />);
    rerender(<ConnectivityToast state="offline" />);
    advance(5_000 + 4_000);
    rerender(<ConnectivityToast state="online" />);
    advance(5_000);
    const card = screen.getByTestId('connectivity-toast');
    expect(card.querySelectorAll('svg')).toHaveLength(0);
    expect(classes(card)).toEqual(expect.arrayContaining(['border-success', 'p-4', 'max-w-[356px]', 'gap-3']));
    expect(classes(card)).not.toContain('p-6');
    expect(card.querySelector('[data-class~="bg-success/15"]')).not.toBeNull();
    expect(classes(screen.getByText('Connection restored'))).not.toContain('text-warning-text');
    expect(classes(screen.getByText('Connection restored'))).toContain('font-medium');
    expect(classes(screen.getByText('Connection restored'))).toContain('text-foreground');
    expect(classes(screen.getByText('✕'))).toContain('text-foreground');
  });

  it('(c9) the warning glyph is decorative: it sits inside aria-hidden', () => {
    const { rerender } = render(<ConnectivityToast state="online" />);
    rerender(<ConnectivityToast state="offline" />);
    advance(5_000);
    const svg = screen.getByTestId('connectivity-toast').querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.closest('[aria-hidden="true"]')).toBeTruthy();
  });

  it('shows nothing on mount', () => {
    render(<ConnectivityToast state="offline" />);
    advance(10_000);
    expect(toast()).toBeNull();
  });

  it('shows Device went offline once the change holds 5 s, then hides after 4 s', () => {
    const { rerender } = render(<ConnectivityToast state="online" />);
    rerender(<ConnectivityToast state="offline" />);
    advance(4_999);
    expect(toast()).toBeNull();
    advance(1);
    expect(toast()?.textContent).toContain('Device went offline');
    expect(toast()?.textContent).toContain(DESCRIPTION);
    advance(4_000);
    expect(toast()).toBeNull();
  });

  it('shows nothing for a flap inside the settle window', () => {
    const { rerender } = render(<ConnectivityToast state="online" />);
    rerender(<ConnectivityToast state="offline" />);
    advance(4_999);
    rerender(<ConnectivityToast state="online" />);
    advance(5_000);
    expect(toast()).toBeNull();
  });

  it('reads Website is unreachable when degraded', () => {
    const { rerender } = render(<ConnectivityToast state="online" />);
    rerender(<ConnectivityToast state="degraded" />);
    advance(5_000);
    expect(toast()?.textContent).toContain('Website is unreachable');
  });

  it('reads Connection restored, with no description, after an outage', () => {
    const { rerender } = render(<ConnectivityToast state="online" />);
    rerender(<ConnectivityToast state="offline" />);
    advance(5_000 + 4_000);
    rerender(<ConnectivityToast state="online" />);
    advance(5_000);
    expect(toast()?.textContent).toContain('Connection restored');
    expect(toast()?.textContent).not.toContain('keep selling');
  });

  it('Close hides it', () => {
    const { rerender } = render(<ConnectivityToast state="online" />);
    rerender(<ConnectivityToast state="offline" />);
    advance(5_000);
    fireEvent.click(screen.getByLabelText('Close'));
    expect(toast()).toBeNull();
  });
});
