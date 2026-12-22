import { cleanup, fireEvent, render, screen, waitFor, within, type RenderOptions } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { scannerDeviceKey, type ScannerProfile, type TraceAnalysis } from '@tallyui/pos';
import { BarcodeScanningSettings, type BarcodeScanningValues, type BarcodeSoundValues } from '../settings';
import type { BarcodeScanningSettingsProps } from '../settings/barcode-scanning-settings';
import { scannerStatusLabel } from '../settings/barcode-input-sources';
import { historyResult, keyGlyph } from '../settings/barcode-test-history';
import { Button } from '../ui/button';
import { ICON_NAMES, IconSetProvider, type IconSet } from '../ui/icon/icon-set';
import { Text } from '../ui/text';
import { findFiber, renderedClasses } from './fiber';

vi.mock('../ui/text', { spy: true });

afterEach(cleanup);

const VALUES: BarcodeScanningValues = { threshold: 24, minChars: 8, prefix: '#', suffix: '' };

function setup(values: BarcodeScanningValues = VALUES, wrapper?: RenderOptions['wrapper']) {
  const onChange = vi.fn();
  const view = render(<BarcodeScanningSettings values={values} onChange={onChange} />, { wrapper });
  return { onChange, view };
}
const field = (id: string) => screen.getByTestId(`settings-barcode-${id}`) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } });

describe('BarcodeScanningSettings', () => {
  it("shows v2's four Scanning rows with the current values", () => {
    setup();
    expect(screen.getByText('Scanning')).toBeTruthy();
    for (const label of ['Barcode Average Time Input Threshold (ms)', 'Barcode Minimum Length',
      'Barcode Scanner Prefix', 'Barcode Scanner Suffix']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(['threshold', 'min-chars', 'prefix', 'suffix'].map((id) => field(id).value)).toEqual(['24', '8', '#', '']);
  });

  it('a number field reports a whole number and drops other characters', () => {
    const { onChange } = setup();
    type('threshold', '30');
    expect(onChange).toHaveBeenLastCalledWith({ threshold: 30 });
    type('min-chars', '1a2');
    expect(onChange).toHaveBeenLastCalledWith({ minChars: 12 });
    expect(field('min-chars').value).toBe('12');
    type('min-chars', '-5');
    expect(onChange).toHaveBeenLastCalledWith({ minChars: 5 });
    expect(onChange).toHaveBeenCalledTimes(3);
    for (const [patch] of onChange.mock.calls) {
      for (const value of Object.values(patch)) expect(Number.isInteger(value)).toBe(true);
    }
  });

  it('an emptied number field reports nothing and shows the saved value again on blur', () => {
    const { onChange } = setup();
    type('threshold', '');
    expect(field('threshold').value).toBe('');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(field('threshold'));
    expect(field('threshold').value).toBe('24');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('prefix and suffix report their own key as typed', () => {
    const { onChange } = setup();
    type('prefix', ' ]C1');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ prefix: ' ]C1' });
    onChange.mockClear();
    type('suffix', '\t');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ suffix: '\t' });
  });

  it('a number field follows a new value from the app', () => {
    const { onChange, view } = setup();
    expect(field('threshold').value).toBe('24');
    view.rerender(<BarcodeScanningSettings values={{ ...VALUES, threshold: 40 }} onChange={onChange} />);
    expect(field('threshold').value).toBe('40');
  });
});

describe('sound section', () => {
  const values: BarcodeSoundValues = { enabled: true, theme: 'soft', volume: 0.15, success: true, failure: true };
  const soundProps = (overrides?: Partial<BarcodeSoundValues>) => ({
    values: { ...values, ...overrides }, onChange: vi.fn(), onTest: vi.fn(),
  });
  const settings = (sound: BarcodeScanningSettingsProps['sound']) =>
    <BarcodeScanningSettings values={VALUES} onChange={vi.fn()} sound={sound} />;
  const control = (id: string) => screen.getByTestId(`barcode-sound-${id}`);

  it('SS1: omits Sound when no sound prop is given', () => {
    setup();
    expect(screen.queryByTestId('barcode-sound')).toBeNull();
  });

  it('SS2: shows only the unchecked enable switch when disabled', () => {
    const sound = soundProps({ enabled: false });
    render(settings(sound));
    expect(control('enabled')).toBe(screen.getByRole('switch', { name: 'Play a sound on scan', checked: false }));
    expect(screen.queryByTestId('barcode-sound-options')).toBeNull();
    fireEvent.click(control('enabled'));
    expect(sound.onChange).toHaveBeenCalledExactlyOnceWith({ enabled: true });
  });

  it('SS3: presents the themes in order and selects via radio or label', () => {
    const sound = soundProps();
    render(settings(sound));
    for (const label of ['Sound theme', 'Volume', 'Success sound', 'Failure sound']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(control('success')).toBe(screen.getByRole('switch', { name: 'Success sound', checked: true }));
    expect(control('failure')).toBe(screen.getByRole('switch', { name: 'Failure sound', checked: true }));
    expect(control('enabled')).toBe(screen.getByRole('switch', { name: 'Play a sound on scan', checked: true }));
    const group = within(screen.getByRole('radiogroup', { name: 'Sound theme' }));
    const radios = group.getAllByRole('radio');
    expect(radios).toEqual(['classic', 'checkout', 'soft'].map((theme) => control(`theme-${theme}`)));
    for (const [index, [label, description]] of [
      ['Classic', 'Bright rising blip / low buzz'], ['Checkout', 'Supermarket-style flat beep / double low tone'],
      ['Soft', 'Gentle chime / muted knock — for quiet shops'],
    ].entries()) {
      expect(radios[index]).toBe(group.getByRole('radio', { name: label, checked: label === 'Soft' }));
      expect(group.getByText(label)).toBeTruthy();
      expect(group.getByText(description)).toBeTruthy();
    }
    fireEvent.click(control('theme-checkout'));
    fireEvent.click(group.getByText('Classic'));
    expect(sound.onChange.mock.calls).toEqual([[{ theme: 'checkout' }], [{ theme: 'classic' }]]);
  });

  it('SS3b: pressing a theme label reports only a change', () => {
    const sound = soundProps();
    render(settings(sound));
    fireEvent.click(screen.getByText('Soft'));
    expect(sound.onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Checkout'));
    expect(sound.onChange).toHaveBeenCalledExactlyOnceWith({ theme: 'checkout' });
  });

  it('SS4: previews the requested theme and kind without changing settings', () => {
    const sound = soundProps();
    render(settings(sound));
    for (const theme of ['classic', 'checkout', 'soft']) {
      for (const kind of ['success', 'failure']) {
        expect(control(`preview-${kind}-${theme}`).getAttribute('aria-label')).toBe(`Preview ${kind} sound`);
        fireEvent.click(control(`preview-${kind}-${theme}`));
      }
    }
    expect(control('preview-volume').getAttribute('aria-label')).toBe('Preview success sound');
    fireEvent.click(control('preview-volume'));
    expect(sound.onTest.mock.calls).toEqual([
      ['classic', 'success'], ['classic', 'failure'], ['checkout', 'success'], ['checkout', 'failure'],
      ['soft', 'success'], ['soft', 'failure'], ['soft', 'success'],
    ]);
    expect(sound.onChange).not.toHaveBeenCalled();
  });

  it('SS5: reports the volume one step to the right', () => {
    const sound = soundProps({ volume: 0.3 });
    render(settings(sound));
    const slider = within(control('volume')).getByRole('slider');
    expect(['now', 'min', 'max'].map((attr) => slider.getAttribute(`aria-value${attr}`))).toEqual(['0.3', '0.05', '0.4']);
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(sound.onChange).toHaveBeenCalledExactlyOnceWith({ volume: 0.35 });
  });

  it('SS6: toggles success and failure independently', () => {
    const sound = soundProps({ success: false, failure: false });
    render(settings(sound));
    expect(control('success')).toBe(screen.getByRole('switch', { name: 'Success sound', checked: false }));
    expect(control('failure')).toBe(screen.getByRole('switch', { name: 'Failure sound', checked: false }));
    fireEvent.click(control('success'));
    fireEvent.click(control('failure'));
    expect(sound.onChange.mock.calls).toEqual([[{ success: true }], [{ failure: true }]]);
  });

  it('SS7: shows the vibration row only when the app supplies haptic', () => {
    const view = render(settings(soundProps()));
    expect(screen.queryByTestId('barcode-sound-haptic')).toBeNull();
    expect(screen.queryByText('Failure vibration')).toBeNull();
    const sound = soundProps({ haptic: true });
    view.rerender(settings(sound));
    expect(screen.getByText('Failure vibration')).toBeTruthy();
    expect(control('haptic')).toBe(screen.getByRole('switch', { name: 'Failure vibration', checked: true }));
    fireEvent.click(control('haptic'));
    expect(sound.onChange).toHaveBeenCalledExactlyOnceWith({ haptic: false });
    const off = soundProps({ haptic: false });
    view.rerender(settings(off));
    expect(screen.getByText('Failure vibration')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'Failure vibration', checked: false }));
    expect(off.onChange).toHaveBeenCalledExactlyOnceWith({ haptic: true });
  });

  it('SS8: places Sound between Scanning and Scanner, before the test group', () => {
    const device = { available: true, connected: false, connectedDeviceKey: null, connect: vi.fn(), disconnect: vi.fn() };
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()} sound={soundProps()} test={{ analysis: null }}
      inputSources={{ profiles: [], controls: { hid: device, serial: device }, onRemove: vi.fn() }} />);
    const titles = ['Scanning', 'Sound', 'Scanner', 'Barcode Scanning Test'].map((title) => screen.getByText(title));
    titles.slice(1).forEach((title, index) => {
      expect(titles[index].compareDocumentPosition(title)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });
  });
});

describe('input sources', () => {
  const hidProfile: ScannerProfile = { deviceKey: 'hid-pos:1504:4608', name: 'Counter', deviceName: 'USB scanner',
    connectionType: 'hid-pos', vendorId: 1504, productId: 4608 };
  const serialProfile: ScannerProfile = { deviceKey: 'bluetooth-spp:abc', deviceName: 'Handheld',
    connectionType: 'bluetooth-spp', serviceUuid: 'abc' };
  const control = (available: boolean, connectedDeviceKey: string | null = null) => ({
    available, connected: connectedDeviceKey !== null, connectedDeviceKey,
    connect: vi.fn(async () => {}), disconnect: vi.fn(async () => {}),
  });
  const sources = () => ({ profiles: [hidProfile, serialProfile], onRemove: vi.fn(),
    controls: { hid: control(true, hidProfile.deviceKey), serial: control(false) } });
  const settings = (inputSources: BarcodeScanningSettingsProps['inputSources']) => <>
    <BarcodeScanningSettings values={VALUES} onChange={vi.fn()} inputSources={inputSources} /><PortalHost />
  </>;
  const text = (id: string) => screen.getByTestId(id).textContent;
  const click = (id: string) => fireEvent.click(screen.getByTestId(id));

  it('IS1: hides Scanner without input sources or an available control', () => {
    const { view } = setup();
    expect(screen.queryByTestId('barcode-input-sources')).toBeNull();
    view.rerender(settings({ ...sources(), controls: { hid: control(false), serial: control(false) } }));
    expect(screen.queryByTestId('barcode-input-sources')).toBeNull();
  });

  it('IS2: explains keyboard pairing when there are no saved scanners', () => {
    render(settings({ ...sources(), profiles: [] }));
    expect(screen.getByText('Almost all barcode scanners pair as a Bluetooth or USB keyboard. Pair it in your device’s settings, then scan into the POS — the POS recognises the scan automatically.')).toBeTruthy();
    expect(text('scanner-no-setup-needed')).toBe('No setup needed for most scanners.');
    expect(text('scanner-advanced-trigger')).toBe('Connect a scanner directly (advanced)');
    expect(screen.queryByTestId('scanner-registered-hint')).toBeNull();
  });

  it('IS3: lists saved names, device details and the registered hint', () => {
    render(settings(sources()));
    expect(text(`scanner-profile-${hidProfile.deviceKey}`)).toContain('Counter');
    expect(text(`scanner-profile-${hidProfile.deviceKey}`)).not.toContain('USB scanner');
    expect(text(`scanner-profile-${serialProfile.deviceKey}`)).toContain('Handheld');
    expect(text(`scanner-profile-${hidProfile.deviceKey}-detail`)).toBe('HID POS · 1504:4608');
    expect(text(`scanner-profile-${serialProfile.deviceKey}-detail`)).toBe('Bluetooth serial · abc');
    expect(text('scanner-registered-hint')).toBe('Scans from these devices are captured directly, with no typing-speed guesswork. Keyboard-mode scanners still work alongside them — those need no setup.');
    expect(text('scanner-advanced-trigger')).toBe('Connect another scanner (advanced)');
    expect(screen.queryByTestId('scanner-no-setup-needed')).toBeNull();
  });

  it('IS3b: joins the device detail with the locale separator', () => {
    render(<I18nProvider locale="en" resources={{ en: { 'common.detail_separator': ' / ' } }}>{settings(sources())}</I18nProvider>);
    expect(text(`scanner-profile-${hidProfile.deviceKey}-detail`)).toBe('HID POS / 1504:4608');
    expect(text(`scanner-profile-${serialProfile.deviceKey}-detail`)).toBe('Bluetooth serial / abc');
  });

  it('IS3c: a device with no identity, or half of one, shows its type alone, with no separator', () => {
    render(<I18nProvider locale="en" resources={{ en: { 'common.detail_separator': ' / ' } }}>{settings({ ...sources(), profiles: [
      { connectionType: 'keyboard', deviceKey: 'kb', deviceName: '' },
      // No writer saves a vendor id without a product id; the schema allows it (a legacy or imported profile), so it must not print "1504:undefined".
      { connectionType: 'hid-pos', deviceKey: 'half', deviceName: '', vendorId: 1504 },
    ] })}</I18nProvider>);
    expect(text('scanner-profile-kb-detail')).toBe('Keyboard mode');
    expect(text('scanner-profile-half-detail')).toBe('HID POS');
  });

  it.each([
    ['keyboard', 'Registered', 'Registered'], ['usb-serial', 'Connected', 'Not plugged in'],
    ['bluetooth-spp', 'Connected', 'Not in range'], ['bluetooth-le', 'Connected', 'Not in range'],
    ['hid-pos', 'Connected', 'Not connected'],
  ] as const)('IS4: labels live and saved %s scanners', (connectionType, live, offline) => {
    expect(scannerStatusLabel(connectionType, true)).toBe(live);
    expect(scannerStatusLabel(connectionType, false)).toBe(offline);
    render(settings({ ...sources(), controls: { serial: control(true, 'live'), hid: control(false) },
      profiles: ['live', 'offline'].map((deviceKey) => ({ connectionType, deviceKey, deviceName: '' })) }));
    expect(text('scanner-profile-live-status')).toBe(live);
    expect(text('scanner-profile-offline-status')).toBe(offline);
  });

  it('(c6) keeps a keyboard profile muted even when its key matches a live control', () => {
    vi.mocked(Text).mockClear();
    render(settings({ ...sources(), controls: { serial: control(true, 'live'), hid: control(false) },
      profiles: [{ connectionType: 'keyboard', deviceKey: 'live', deviceName: '' }] }));
    expect(vi.mocked(Text).mock.calls.map(([props]) => props)).toContainEqual(expect.objectContaining({
      testID: 'scanner-profile-live-status', children: 'Registered', className: expect.not.stringContaining('text-success'),
    }));
  });

  it('IS5: matches the live HID key without marking the Bluetooth scanner connected', () => {
    render(settings(sources()));
    expect(text(`scanner-profile-${hidProfile.deviceKey}-status`)).toBe('Connected');
    expect(text(`scanner-profile-${serialProfile.deviceKey}-status`)).toBe('Not in range');
  });

  it('(c3) keeps the success colour for a translated connected scanner', () => {
    const id = `scanner-profile-${hidProfile.deviceKey}-status`;
    render(<I18nProvider locale="fr" resources={{ fr: { 'barcode_sources.status_connected': 'Connecté' } }}>{settings(sources())}</I18nProvider>);
    expect(text(id)).toBe('Connecté');
    expect(vi.mocked(Text).mock.calls.map(([props]) => props)).toContainEqual(expect.objectContaining({
      testID: id, children: 'Connecté', className: expect.stringContaining('text-success'),
    }));
  });

  it('(c4) translates the scanner heading, guide and UUID error', () => {
    const fr = { 'barcode_sources.title': 'Lecteur', 'barcode_sources.guide': 'Guide du lecteur', 'barcode_sources.invalid_uuid': 'UUID invalide' };
    const props = { ...sources(), controls: { hid: control(false), serial: control(true) }, onOpenGuide: vi.fn(), onAddProfile: vi.fn() };
    render(<I18nProvider locale="fr" resources={{ fr }}>{settings(props)}</I18nProvider>);
    expect(screen.getByText('Lecteur')).toBeTruthy();
    expect(text('scanner-setup-guide-link')).toBe('Guide du lecteur');
    click('scanner-advanced-trigger');
    fireEvent.change(screen.getByTestId('bluetooth-service-class-id-input'), { target: { value: 'abc' } });
    click('bluetooth-service-class-id-add');
    expect(text('bluetooth-service-class-id-error')).toBe('UUID invalide');
  });

  it('I1: the scanner row menu uses the active icon set’s more glyph', () => {
    const set = Object.fromEntries(ICON_NAMES.map((name) => [name, () => <svg data-glyph={name} />])) as IconSet;
    const { view } = setup(VALUES, ({ children }) => <IconSetProvider set={set}>{children}</IconSetProvider>);
    view.rerender(settings(sources()));
    const menu = screen.getByTestId(`scanner-profile-${serialProfile.deviceKey}-menu`);
    expect(menu.querySelector('[data-glyph="more"]')).not.toBeNull();
  });

  it('IS6: Remove passes the chosen profile to the app', () => {
    const props = sources();
    render(settings(props));
    click(`scanner-profile-${serialProfile.deviceKey}-menu`);
    click(`scanner-profile-${serialProfile.deviceKey}-remove`);
    expect(props.onRemove).toHaveBeenCalledExactlyOnceWith(serialProfile);
  });

  it.each([
    ['hid', 'serial', 'Connect over USB', 'Disconnect USB scanner'],
    ['serial', 'hid', 'Connect over Bluetooth serial', 'Disconnect Bluetooth serial scanner'],
  ] as const)('IS7: the sheet connects and disconnects the available %s scanner', (source, other, connect, disconnect) => {
    const props = sources();
    const controls = { hid: control(source === 'hid'), serial: control(source === 'serial') };
    const view = render(settings({ ...props, controls }));
    expect(screen.queryByTestId('scanner-advanced-content')).toBeNull();
    click('scanner-advanced-trigger');
    expect(text('scanner-advanced-content')).toContain(text('scanner-advanced-trigger'));
    expect(screen.queryByTestId(`${other}-connect-button`)).toBeNull();
    expect(text(`${source}-connect-button`)).toBe(connect);
    click(`${source}-connect-button`);
    expect(controls[source].connect).toHaveBeenCalledTimes(1);
    view.rerender(settings({ ...props, controls: { ...controls, [source]: { ...controls[source], connected: true } } }));
    expect(text(`${source}-connect-button`)).toBe(disconnect);
    click(`${source}-connect-button`);
    expect(controls[source].disconnect).toHaveBeenCalledTimes(1);
  });

  it.each([['en', 'Close'], ['fr', 'Fermer']])('(j9) names the sheet close control from the %s catalogue', (locale, label) => {
    render(<I18nProvider locale={locale} resources={{ fr: { 'common.close': 'Fermer' } }}>{settings(sources())}</I18nProvider>);
    click('scanner-advanced-trigger');
    expect(within(screen.getByTestId('scanner-advanced-content')).getByLabelText(label)).toBeTruthy();
  });

  it('IS8: offers the guide only when the app provides it', () => {
    const onOpenGuide = vi.fn();
    const view = render(settings(sources()));
    expect(screen.queryByTestId('scanner-setup-guide-link')).toBeNull();
    view.rerender(settings({ ...sources(), onOpenGuide }));
    expect(text('scanner-setup-guide-link')).toBe('Scanner setup guide');
    expect(screen.getByTestId('scanner-setup-guide-link').getAttribute('role')).toBe('link');
    click('scanner-setup-guide-link');
    expect(onOpenGuide).toHaveBeenCalledTimes(1);
  });

  it('IS9: uses the connection type for both the name and detail of an unnamed scanner', () => {
    render(settings({ ...sources(), profiles: [{ connectionType: 'usb-serial', deviceKey: 'bare', deviceName: '' }] }));
    const row = screen.getByTestId('scanner-profile-bare');
    const labels = screen.getAllByText('USB');
    expect(labels).toHaveLength(2);
    expect(labels.every((label) => row.contains(label))).toBe(true);
  });

  const U = '0000ffe0-0000-1000-8000-00805f9b34fb';

  it('Scanner close S1', () => {
    render(settings({ ...sources(), controls: { hid: control(true), serial: control(true) }, onAddProfile: vi.fn(), onOpenGuide: vi.fn() }));
    click('scanner-advanced-trigger');
    const sheet = within(screen.getByTestId('scanner-advanced-content'));
    expect(sheet.getByTestId('scanner-advanced-content-close')).toBeTruthy();
    const close = sheet.getByTestId('scanner-advanced-content-footer-close');
    expect(close.getAttribute('role')).toBe('button');
    expect(close.textContent).toBe('Close');
    const guide = sheet.getByTestId('bluetooth-service-class-id-docs-link');
    expect(guide.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Scanner close S2', async () => {
    render(settings(sources()));
    click('scanner-advanced-trigger');
    click('scanner-advanced-content-footer-close');
    await waitFor(() => expect(screen.queryByTestId('scanner-advanced-content')).toBeNull());
  });

  it('Scanner close S3', async () => {
    render(settings({ ...sources(), controls: { hid: control(false), serial: control(true) }, onAddProfile: vi.fn() }));
    click('scanner-advanced-trigger');
    const input = screen.getByTestId('bluetooth-service-class-id-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: U } });
    expect(input.value).toBe(U);
    click('scanner-advanced-content-footer-close');
    await waitFor(() => expect(screen.queryByTestId('scanner-advanced-content')).toBeNull());
    click('scanner-advanced-trigger');
    expect((screen.getByTestId('bluetooth-service-class-id-input') as HTMLInputElement).value).toBe('');
  });

  it('Scanner close S4', () => {
    render(<I18nProvider locale="fr" resources={{ fr: { 'common.close': 'Fermer' } }}>{settings(sources())}</I18nProvider>);
    click('scanner-advanced-trigger');
    expect(text('scanner-advanced-content-footer-close')).toBe('Fermer');
  });

  it('IS10: hides the UUID field without the add callback or serial availability', () => {
    const view = render(settings({ ...sources(), controls: { hid: control(true), serial: control(true) } }));
    click('scanner-advanced-trigger');
    expect(screen.getByTestId('scanner-advanced-content')).toBeTruthy();
    expect(screen.queryByTestId('bluetooth-service-class-id-control')).toBeNull();
    view.rerender(settings({ ...sources(), onAddProfile: vi.fn() }));
    expect(screen.getByTestId('scanner-advanced-content')).toBeTruthy();
    expect(screen.queryByTestId('bluetooth-service-class-id-control')).toBeNull();
  });

  it('IS11: rejects an invalid UUID and clears the error on editing', () => {
    const onAddProfile = vi.fn();
    render(settings({ ...sources(), controls: { hid: control(false), serial: control(true) }, onAddProfile }));
    click('scanner-advanced-trigger');
    const input = screen.getByTestId('bluetooth-service-class-id-input');
    fireEvent.change(input, { target: { value: 'abc' } });
    click('bluetooth-service-class-id-add');
    expect(text('bluetooth-service-class-id-error')).toBe('Enter a full 128-bit UUID in 8-4-4-4-12 format.');
    expect(onAddProfile).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'abcd' } });
    expect(screen.queryByTestId('bluetooth-service-class-id-error')).toBeNull();
  });

  it('IS12: rejects a registered UUID regardless of case', () => {
    const onAddProfile = vi.fn();
    const deviceKey = scannerDeviceKey({ connectionType: 'bluetooth-spp', serviceUuid: U });
    render(settings({ ...sources(), controls: { hid: control(false), serial: control(true) }, onAddProfile,
      profiles: [{ ...serialProfile, deviceKey, serviceUuid: U }] }));
    click('scanner-advanced-trigger');
    fireEvent.change(screen.getByTestId('bluetooth-service-class-id-input'), { target: { value: U.toUpperCase() } });
    click('bluetooth-service-class-id-add');
    expect(text('bluetooth-service-class-id-status')).toBe('That Bluetooth service-class UUID is already registered.');
    expect(onAddProfile).not.toHaveBeenCalled();
  });

  it('IS13: submits the normalized Bluetooth profile and clears the saved UUID', async () => {
    const onAddProfile = vi.fn(async () => {});
    render(settings({ ...sources(), controls: { hid: control(false), serial: control(true) }, onAddProfile }));
    click('scanner-advanced-trigger');
    const input = screen.getByTestId('bluetooth-service-class-id-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: `  ${U.toUpperCase()} ` } });
    click('bluetooth-service-class-id-add');
    expect(onAddProfile).toHaveBeenCalledExactlyOnceWith({ deviceKey: scannerDeviceKey({ connectionType: 'bluetooth-spp', serviceUuid: U }),
      name: '', connectionType: 'bluetooth-spp', deviceName: '', serviceUuid: U, createdAt: expect.any(String) });
    expect((await screen.findByTestId('bluetooth-service-class-id-status')).textContent).toBe('Bluetooth scanner UUID added');
    expect(input.value).toBe('');
  });

  it('IS14: reports a failed save and keeps the UUID for retry', async () => {
    const onAddProfile = vi.fn(async () => { throw new Error('db'); });
    render(settings({ ...sources(), controls: { hid: control(false), serial: control(true) }, onAddProfile }));
    click('scanner-advanced-trigger');
    const input = screen.getByTestId('bluetooth-service-class-id-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: U } });
    click('bluetooth-service-class-id-add');
    expect((await screen.findByTestId('bluetooth-service-class-id-error')).textContent).toBe('Scanner setting could not be saved.');
    expect(input.value).toBe(U);
    expect(screen.queryByTestId('bluetooth-service-class-id-status')).toBeNull();
  });

  it('IS15: reopening the sheet clears the UUID and its validation error', () => {
    render(settings({ ...sources(), controls: { hid: control(false), serial: control(true) }, onAddProfile: vi.fn() }));
    click('scanner-advanced-trigger');
    fireEvent.change(screen.getByTestId('bluetooth-service-class-id-input'), { target: { value: 'abc' } });
    click('bluetooth-service-class-id-add');
    expect(text('bluetooth-service-class-id-error')).toBe('Enter a full 128-bit UUID in 8-4-4-4-12 format.');
    click('scanner-advanced-content-close');
    click('scanner-advanced-trigger');
    expect(screen.queryByTestId('bluetooth-service-class-id-error')).toBeNull();
    expect((screen.getByTestId('bluetooth-service-class-id-input') as HTMLInputElement).value).toBe('');
  });

  it('IS16: offers UUID help only when the app provides a guide', () => {
    const props = { ...sources(), controls: { hid: control(false), serial: control(true) }, onAddProfile: vi.fn() };
    const onOpenGuide = vi.fn();
    const view = render(settings(props));
    click('scanner-advanced-trigger');
    const field = within(screen.getByTestId('bluetooth-service-class-id-control'));
    expect(field.queryByTestId('bluetooth-service-class-id-docs-link')).toBeNull();
    view.rerender(settings({ ...props, onOpenGuide }));
    const link = field.getByTestId('bluetooth-service-class-id-docs-link');
    expect(link.textContent).toBe('Find your scanner’s service UUID');
    expect(link.getAttribute('role')).toBe('link');
    fireEvent.click(link);
    expect(onOpenGuide).toHaveBeenCalledTimes(1);
  });

  it('BC9 uses text-sm for the scanner setup and troubleshooting guide labels', () => {
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()} inputSources={{ ...sources(), onOpenGuide: vi.fn() }}
      test={{ analysis: null, onOpenTroubleshooting: vi.fn() }} />);
    for (const [id, label] of [
      ['scanner-setup-guide-link', 'Scanner setup guide'],
      ['barcode-test-troubleshooting-link', 'Troubleshooting guide'],
    ]) {
      const classes = renderedClasses(within(screen.getByTestId(id)).getByText(label));
      expect(classes).toContain('text-sm');
      expect(classes).not.toContain('text-xs');
    }
  });

  it('(EL1) each guide link draws the external-link glyph, hidden, after its text', () => {
    const inputSources = { ...sources(), controls: { hid: control(false), serial: control(true) }, onAddProfile: vi.fn(), onOpenGuide: vi.fn() };
    render(<><BarcodeScanningSettings values={VALUES} onChange={vi.fn()} inputSources={inputSources}
      test={{ analysis: null, onOpenTroubleshooting: vi.fn() }} /><PortalHost /></>);
    click('scanner-advanced-trigger');
    for (const [id, name] of [
      ['scanner-setup-guide-link', 'Scanner setup guide'],
      ['barcode-test-troubleshooting-link', 'Troubleshooting guide'],
      ['bluetooth-service-class-id-docs-link', 'Find your scanner’s service UUID'],
    ]) {
      const link = screen.getByTestId(id);
      expect(screen.getByRole('link', { name })).toBe(link);
      const svg = link.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(link.contains(svg?.parentElement?.closest('[aria-hidden="true"]') ?? null)).toBe(true);
      expect(svg?.compareDocumentPosition(within(link).getByText(name))).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    }
  });
});

describe('test verdict', () => {
  function analysis(over: Partial<TraceAnalysis>): TraceAnalysis {
    return {
      raw: '', code: '', avgGapMs: 200, gaps: [], detectedAsScan: false, tooShort: false,
      nearMiss: false, leadingSymbol: null, trailingEnter: false, shiftMangled: false, suggestions: [],
      ...over,
    };
  }

  it('V0: has no test section without test, and shows capture before any analysis', () => {
    const { onChange, view } = setup();
    expect(screen.queryByText('Barcode Scanning Test')).toBeNull();
    view.rerender(<BarcodeScanningSettings values={VALUES} onChange={onChange}
      test={{ analysis: null, capture: <Text testID="cap">c</Text> }} />);
    expect(screen.getByText('Barcode Scanning Test')).toBeTruthy();
    expect(screen.getByTestId('cap').textContent).toBe('c');
    expect(screen.queryByTestId('barcode-test-verdict')).toBeNull();
  });

  it('V1: shows a scan and its rounded gap under the current threshold', () => {
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()}
      test={{ analysis: analysis({ detectedAsScan: true, code: '0123', avgGapMs: 9.4 }) }} />);
    expect(screen.getByTestId('barcode-test-headline').textContent).toBe('Detected as a scan → 0123');
    expect(screen.getByTestId('barcode-test-detail').textContent)
      .toBe('Average keystroke gap 9ms, under the 24ms threshold');
  });

  it('V2: shows a near miss with its rounded gap and current threshold', () => {
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()}
      test={{ analysis: analysis({ nearMiss: true, avgGapMs: 31.2 }) }} />);
    expect(screen.getByTestId('barcode-test-headline').textContent)
      .toContain('Treated as typing — average gap 31ms is above your 24ms threshold');
  });

  it('V3: explains that a single key has no gaps to measure', () => {
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()}
      test={{ analysis: analysis({ avgGapMs: Infinity }) }} />);
    expect(screen.getByTestId('barcode-test-headline').textContent)
      .toBe('Treated as typing — only one key pressed, so there are no gaps to measure');
  });

  it('V4: shows correctly ignored typing', () => {
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()}
      test={{ analysis: analysis({ avgGapMs: 180 }) }} />);
    expect(screen.getByTestId('barcode-test-headline').textContent)
      .toBe('Treated as typing (average gap 180ms) — correctly ignored');
  });

  it('V5: renders exactly one headline, with scan taking precedence', () => {
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()}
      test={{ analysis: analysis({ detectedAsScan: true, nearMiss: true, code: 'X', avgGapMs: 10 }) }} />);
    expect(screen.getAllByTestId('barcode-test-headline')).toHaveLength(1);
    expect(screen.getByTestId('barcode-test-headline').textContent).toBe('Detected as a scan → X');
  });

  it('V6: Apply passes exactly the suggestion settings once', () => {
    const onChange = vi.fn();
    render(<BarcodeScanningSettings values={VALUES} onChange={onChange} test={{ analysis: analysis({
      nearMiss: true, avgGapMs: 31.2,
      suggestions: [{ kind: 'raise-threshold', value: 40, settings: { threshold: 40 } }],
    }) }} />);
    expect(screen.getByTestId('barcode-test-suggestion-raise-threshold-title').textContent)
      .toBe('Raise threshold to 40ms — your scanner averages 31ms');
    fireEvent.click(screen.getByTestId('barcode-test-apply-raise-threshold'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ threshold: 40 });
  });

  it('V7: shows Shift and trailing Enter notes only when their flags are true', () => {
    const onChange = vi.fn();
    const view = render(<BarcodeScanningSettings values={VALUES} onChange={onChange}
      test={{ analysis: analysis({ shiftMangled: true, trailingEnter: true }) }} />);
    expect(screen.getByTestId('barcode-test-shift').textContent)
      .toContain('Scanner is sending Shift as separate keys');
    expect(screen.getByTestId('barcode-test-shift').textContent)
      .toContain('Reconfigure it to a US-keyboard / no-modifier mode.');
    expect(screen.getByTestId('barcode-test-trailing-enter').textContent)
      .toBe('Trailing Enter detected and ignored — no suffix needed');
    view.rerender(<BarcodeScanningSettings values={VALUES} onChange={onChange}
      test={{ analysis: analysis({ shiftMangled: false, trailingEnter: false }) }} />);
    expect(screen.queryByTestId('barcode-test-shift')).toBeNull();
    expect(screen.queryByTestId('barcode-test-trailing-enter')).toBeNull();
  });

  it('G1: draws the Troubleshooting guide link before any analysis and calls back once', () => {
    const onOpenTroubleshooting = vi.fn();
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()} test={{ analysis: null, onOpenTroubleshooting }} />);
    fireEvent.click(screen.getByRole('link', { name: 'Troubleshooting guide' }));
    expect(onOpenTroubleshooting).toHaveBeenCalledTimes(1);
  });

  it('G2: draws no Troubleshooting guide link without the callback', () => {
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()} test={{ analysis: null }} />);
    expect(screen.queryByTestId('barcode-test-troubleshooting-link')).toBeNull();
  });

  it('G3: draws the Troubleshooting guide link after the verdict', () => {
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()} test={{
      analysis: analysis({ detectedAsScan: true, code: '0123', avgGapMs: 9.4 }), onOpenTroubleshooting: vi.fn(),
    }} />);
    const link = screen.getByTestId('barcode-test-troubleshooting-link');
    expect(screen.getByTestId('barcode-test-verdict').compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy();
  });
});

describe('test chart and history', () => {
  const scan: TraceAnalysis = {
    code: '123', raw: '#123', gaps: [0, 9, 9], avgGapMs: 9.6, detectedAsScan: true, tooShort: false,
    nearMiss: false, leadingSymbol: null, trailingEnter: false, shiftMangled: false, suggestions: [],
  };
  const short = { ...scan, code: '1', tooShort: true };
  const typing = { ...scan, detectedAsScan: false, code: '', raw: 'hi', avgGapMs: Infinity };
  const panel = (test: NonNullable<BarcodeScanningSettingsProps['test']>) =>
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()} test={test} />);

  it('TH1: uses glyphs for Shift and both Enter names, preserving other keys', () => {
    expect(['Shift', 'Enter', 'Return', 'a'].map(keyGlyph)).toEqual(['⇧', '↵', '↵', 'a']);
  });

  it('TH2: distinguishes scans, too-short scans and typing', () => {
    expect([scan, short, typing].map(historyResult)).toEqual(['scan', 'too short', 'typing']);
  });

  it('TH3: analysis alone shows neither chart nor history', () => {
    panel({ analysis: scan });
    expect(screen.queryByTestId('barcode-test-chart')).toBeNull();
    expect(screen.queryByTestId('barcode-test-history')).toBeNull();
  });

  it('TH4: labels each bar with its key and shows rounded gaps before the verdict', () => {
    render(
      <BarcodeScanningSettings
        values={{ ...VALUES, threshold: 30 }}
        onChange={vi.fn()}
        test={{ analysis: { ...scan, gaps: [0, 25.4, 40] }, keys: ['0', 'Shift', 'Enter'] }}
      />
    );
    const bars = screen.getAllByTestId(/^barcode-test-bar-\d+$/);
    expect(bars).toHaveLength(3);
    for (const [index, glyph] of ['0', '⇧', '↵'].entries()) {
      expect(bars[index].getAttribute('role')).toBe('img');
      expect(within(bars[index]).getByText(glyph)).toBeTruthy();
      expect(within(bars[index]).getByTestId(`barcode-test-bar-${index}-gap`).textContent).toBe(['—', '25', '40'][index]);
    }
    expect(screen.getByTestId('barcode-test-chart-legend').textContent).toContain('30ms');
    expect(bars.map((bar) => bar.getAttribute('aria-label'))).toEqual(['0', 'Shift, 25 ms', 'Enter, 40 ms, over threshold']);
    expect(screen.getAllByLabelText('Enter, 40 ms, over threshold')).toHaveLength(1);
    expect(screen.getByTestId('barcode-test-chart').compareDocumentPosition(screen.getByTestId('barcode-test-verdict')))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('TH5: never labels the first gap as over threshold', () => {
    panel({ analysis: { ...scan, gaps: [100, 5] }, keys: ['Shift', '1'] });
    const bars = screen.getAllByTestId(/^barcode-test-bar-\d+$/);
    expect(bars.map((bar) => bar.getAttribute('aria-label'))).toEqual(['Shift', '1, 5 ms']);
    expect(screen.queryAllByLabelText(/over threshold/)).toHaveLength(0);
  });

  it('TH6: shows the timing prompt for empty gaps', () => {
    panel({ analysis: { ...scan, gaps: [] }, keys: [] });
    expect(screen.getByTestId('barcode-test-chart-empty').textContent).toBe('Scan into this page to see keystroke timing');
  });

  it('TH7: shows Recent attempts in the supplied order after the verdict', () => {
    panel({ analysis: scan, history: [scan, short, typing, { ...typing, raw: '' }] });
    expect(screen.getByText('Recent attempts')).toBeTruthy();
    const rows = screen.getAllByTestId(/^barcode-test-history-\d+$/);
    expect(rows.map((row, index) => ['code', 'result', 'avg'].map((suffix) =>
      within(row).getByTestId(`barcode-test-history-${index}-${suffix}`).textContent)))
      .toEqual([['123', 'scan', '10ms'], ['1', 'too short', '10ms'], ['hi', 'typing', '—'], ['—', 'typing', '—']]);
    expect(screen.getByTestId('barcode-test-verdict').compareDocumentPosition(screen.getByTestId('barcode-test-history')))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('TH8: omits Recent attempts for empty history', () => {
    panel({ analysis: scan, history: [] });
    expect(screen.queryByTestId('barcode-test-history')).toBeNull();
  });

  it('TH9: clamps bar heights between 3px and 60px', () => {
    panel({ analysis: { ...scan, gaps: [0, 90, 0.4] }, keys: ['a', 'b', 'c'] });
    const bars = screen.getAllByTestId(/^barcode-test-bar-\d+$/);
    expect(bars.map((bar) => (bar.firstElementChild as HTMLElement).style.height)).toEqual(['3px', '60px', '3px']);
  });
});

function finePointer() {
  window.matchMedia = vi.fn((media: string) => ({
    media, matches: media === '(pointer: fine)' || media === '(hover: hover)',
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }) as unknown as MediaQueryList);
}

describe('troubleshooting link height', () => {
  it('TG1: under a coarse pointer the Troubleshooting guide link is h-11', () => {
    render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()} test={{ analysis: null, onOpenTroubleshooting: vi.fn() }} />);
    const el = screen.getByTestId('barcode-test-troubleshooting-link');
    const className = findFiber(el, (f) => f.type === Button)?.memoizedProps?.className;
    expect(className).toMatch(/\bh-11\b/);
    expect(className).not.toContain('h-auto');
    expect(className).not.toMatch(/\bpy-0\b/);
  });

  it('TG2: under a fine pointer the Troubleshooting guide link is text height', () => {
    const matchMedia = window.matchMedia;
    try {
      finePointer();
      render(<BarcodeScanningSettings values={VALUES} onChange={vi.fn()} test={{ analysis: null, onOpenTroubleshooting: vi.fn() }} />);
      const el = screen.getByTestId('barcode-test-troubleshooting-link');
      const className = findFiber(el, (f) => f.type === Button)?.memoizedProps?.className;
      expect(className).toContain('h-auto');
      expect(className).toMatch(/\bpy-0\b/);
      expect(className).not.toMatch(/\bh-11\b/);
    } finally {
      window.matchMedia = matchMedia;
    }
  });
});
