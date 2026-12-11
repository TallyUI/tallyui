// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { canOpenDrawer, createEscPosTransport, openDrawerJob, PrintError, type PrinterProfile } from '../index';

const profile = (change: Partial<PrinterProfile>): PrinterProfile => ({ id: 'p1', name: 'Front', connectionType: 'network', ...change });
const bytesOf = (p: PrinterProfile) => Array.from(openDrawerJob(p, 'k').bytes!);

function unsupported(run: () => unknown): void {
  let error: unknown;
  try { run(); } catch (caught) { error = caught; }
  expect(error).toBeInstanceOf(PrintError);
  expect((error as PrintError).code).toBe('unsupported');
}

describe('openDrawerJob bytes', () => {
  it('D1 sends an Epson the real-time kick on pin 2 by default', () => {
    expect(bytesOf(profile({ vendor: 'epson' }))).toEqual([0x10, 0x14, 0x01, 0x00, 0x03]);
  });

  it('D2 sends an Epson the real-time kick on pin 5', () => {
    expect(bytesOf(profile({ vendor: 'epson', drawerConnector: 'pin5' }))).toEqual([0x10, 0x14, 0x01, 0x01, 0x03]);
  });

  it('D3 sends a Star esc-pos printer and a generic usb printer ESC p on pin 2', () => {
    expect(bytesOf(profile({ vendor: 'star', language: 'esc-pos' }))).toEqual([0x1b, 0x70, 0x00, 25, 250]);
    expect(bytesOf(profile({ vendor: 'generic', connectionType: 'usb' }))).toEqual([0x1b, 0x70, 0x00, 25, 250]);
  });

  it('D4 sends a generic printer ESC p on pin 5', () => {
    expect(bytesOf(profile({ vendor: 'generic', drawerConnector: 'pin5' }))).toEqual([0x1b, 0x70, 0x01, 25, 250]);
  });

  it('D5 sends a star-prnt printer the Star pulse on pin 2, with no flush', () => {
    expect(bytesOf(profile({ vendor: 'star', language: 'star-prnt' }))).toEqual([0x1b, 0x07, 20, 20, 0x07]);
  });

  it('D6 sends a star-line printer the Star pulse on pin 5', () => {
    expect(bytesOf(profile({ language: 'star-line', drawerConnector: 'pin5' }))).toEqual([0x1b, 0x07, 20, 20, 0x1a]);
  });

  it('D7 follows the language, not the vendor', () => {
    expect(bytesOf(profile({ vendor: 'epson', language: 'star-prnt' }))).toEqual([0x1b, 0x07, 20, 20, 0x07]);
  });

  it('D8 sends a star-prnt printer the Star pulse on pin 5, with no flush', () => {
    expect(bytesOf(profile({ vendor: 'star', language: 'star-prnt', drawerConnector: 'pin5' }))).toEqual([0x1b, 0x07, 20, 20, 0x1a]);
  });
});

describe('openDrawerJob', () => {
  it('J1 returns a drawer job with the id and bytes only', () => {
    const job = openDrawerJob(profile({ vendor: 'epson' }), 'k1');
    expect(job).toEqual({ id: 'k1', kind: 'drawer', bytes: Uint8Array.from([0x10, 0x14, 0x01, 0x00, 0x03]) });
    expect(job).not.toHaveProperty('html');
    expect(job).not.toHaveProperty('receipt');
  });

  it('J2 refuses the system dialog', () => {
    unsupported(() => openDrawerJob(profile({ connectionType: 'system' }), 'k'));
  });

  it('J3 builds a star-prnt kick instead of refusing it', () => {
    const job = openDrawerJob(profile({ vendor: 'star', language: 'star-prnt' }), 'k');
    expect(job).toEqual({ id: 'k', kind: 'drawer', bytes: Uint8Array.from([0x1b, 0x07, 20, 20, 0x07]) });
  });
});

describe('canOpenDrawer', () => {
  it('C1 is false only without a profile or for the system dialog', () => {
    expect(canOpenDrawer(undefined)).toBe(false);
    expect(canOpenDrawer(profile({ connectionType: 'system' }))).toBe(false);
    expect(canOpenDrawer(profile({ connectionType: 'system', language: 'star-prnt' }))).toBe(false);
    for (const connectionType of ['network', 'bluetooth', 'usb'] as const) {
      for (const language of [undefined, 'esc-pos', 'star-prnt', 'star-line'] as const) {
        expect(canOpenDrawer(profile({ connectionType, language }))).toBe(true);
      }
    }
  });
});

describe('a drawer job through createEscPosTransport', () => {
  it('T1 writes the Epson kick to the sink once', async () => {
    const writes: number[][] = [];
    const epson = profile({ vendor: 'epson' });
    const transport = createEscPosTransport({ sink: { write: async (bytes) => { writes.push(Array.from(bytes)); } }, profile: epson });
    await transport.print(openDrawerJob(epson, 'k'));
    expect(writes).toEqual([[0x10, 0x14, 0x01, 0x00, 0x03]]);
  });

  it('T2 writes the Star kick to the sink once', async () => {
    const writes: number[][] = [];
    const star = profile({ vendor: 'star', language: 'star-line' });
    const transport = createEscPosTransport({ sink: { write: async (bytes) => { writes.push(Array.from(bytes)); } }, profile: star });
    await transport.print(openDrawerJob(star, 'k'));
    expect(writes).toEqual([[0x1b, 0x07, 20, 20, 0x07]]);
  });
});
