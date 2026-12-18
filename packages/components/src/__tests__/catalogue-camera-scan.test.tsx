import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { medusaConnector } from '@tallyui/connector-medusa';
import { Catalogue } from '../sale/catalogue';
import { CameraScanButton } from '../product/camera-scan-button';
import type { ViewfinderProps } from '../product/scanner-viewfinder';
import { renderedClasses } from './fiber';

const traits = medusaConnector.traits.product;
const FakeViewfinder = (_props: ViewfinderProps) => null;
const matchMedia = window.matchMedia;

// jsdom has no matchMedia, which usePointer reads as a coarse pointer; this stub is a mouse.
function finePointer() {
  window.matchMedia = vi.fn((media: string) => ({
    media, matches: media === '(pointer: fine)' || media === '(hover: hover)',
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }) as unknown as MediaQueryList);
}

function renderCatalogue(props: Partial<Parameters<typeof Catalogue>[0]> = {}) {
  return render(<Catalogue products={[]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} {...props} />);
}

describe('Catalogue camera scan', () => {
  afterEach(() => { cleanup(); window.matchMedia = matchMedia; });

  it('has no camera scan button by default, nor without the cameraScanner wiring', () => {
    renderCatalogue();
    expect(screen.queryByTestId('camera-scan-button')).toBeNull();
    expect(screen.queryByTestId('camera-scanner-panel')).toBeNull();
    cleanup();
    renderCatalogue({ cameraScan: true });
    expect(screen.queryByTestId('camera-scan-button')).toBeNull();
  });

  it('keeps the camera scan button off when only the cameraScanner wiring is passed', () => {
    renderCatalogue({ cameraScanner: { viewfinder: FakeViewfinder, onDetected: vi.fn(), onOpen: vi.fn(), scanCount: 0 } });
    expect(screen.queryByTestId('camera-scan-button')).toBeNull();
    expect(screen.queryByTestId('camera-scanner-panel')).toBeNull();
  });

  it('opens and closes the camera scanner from the button and the panel', () => {
    const onOpen = vi.fn();
    renderCatalogue({ cameraScan: true, cameraScanner: { viewfinder: FakeViewfinder, height: 200, onDetected: vi.fn(), onOpen } });
    expect(onOpen).not.toHaveBeenCalled();
    const button = screen.getByTestId('camera-scan-button');
    expect(button.getAttribute('aria-label')).toBe('Scan barcode with camera');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('camera-scanner-panel')).toBeNull();
    fireEvent.click(button);
    expect(screen.getByTestId('camera-scanner-panel').style.height).toBe('200px');
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('camera-scan-button').getAttribute('aria-label')).toBe('Close barcode scanner');
    expect(screen.getByTestId('camera-scan-button').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByTestId('camera-scanner-close'));
    expect(screen.queryByTestId('camera-scanner-panel')).toBeNull();
    expect(screen.getByTestId('camera-scan-button').getAttribute('aria-label')).toBe('Scan barcode with camera');
    fireEvent.click(screen.getByTestId('camera-scan-button'));
    expect(screen.getByTestId('camera-scanner-panel')).toBeTruthy();
    expect(onOpen).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByTestId('camera-scan-button'));
    expect(screen.queryByTestId('camera-scanner-panel')).toBeNull();
  });

  const searchRow = () => screen.getByTestId('camera-scan-button').parentElement as HTMLElement;

  it('makes the search row the band\'s height under a coarse pointer', () => {
    renderCatalogue({ cameraScan: true, cameraScanner: { viewfinder: FakeViewfinder, onDetected: vi.fn() } });
    expect(searchRow().contains(screen.getByPlaceholderText('Search products'))).toBe(true);
    expect(searchRow().style.minHeight).toBe('44px');
  });

  it('leaves the search row unsized under a fine pointer', () => {
    finePointer();
    renderCatalogue({ cameraScan: true, cameraScanner: { viewfinder: FakeViewfinder, onDetected: vi.fn() } });
    expect(searchRow().contains(screen.getByPlaceholderText('Search products'))).toBe(true);
    expect(searchRow().style.minHeight).toBe('');
  });
});

// #1882b: on web an icon's own class beats the colour it would inherit from its parent, so the scan icon carries its colour.
describe('CameraScanButton icon colour', () => {
  afterEach(cleanup);
  const classOf = () => (screen.getByTestId('camera-scan-button').querySelector('svg')?.getAttribute('class') ?? '').split(/\s+/);

  it('is muted when closed and text-primary when open, with no fill', () => {
    render(<CameraScanButton open={false} onPress={vi.fn()} />);
    expect(classOf()).toContain('text-muted-foreground');
    expect(classOf()).not.toContain('text-primary');
    expect(classOf()).not.toContain('text-foreground');
    expect(classOf()).not.toContain('text-secondary-foreground');
    expect(renderedClasses(screen.getByTestId('camera-scan-button'))).not.toContain('bg-secondary');
    cleanup();
    render(<CameraScanButton open onPress={vi.fn()} />);
    expect(classOf()).toContain('text-primary');
    expect(classOf()).not.toContain('text-muted-foreground');
    expect(classOf()).not.toContain('text-secondary-foreground');
    expect(renderedClasses(screen.getByTestId('camera-scan-button'))).not.toContain('bg-secondary');
  });
});
