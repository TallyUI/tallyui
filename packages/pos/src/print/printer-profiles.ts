/**
 * Printers set up on this device. Local only, never replicated; the app adds the collection as
 * `printer_profiles`. Ported from WCPOS v2 `packages/database/src/collections/schemas/printer-profiles.ts`
 * (monorepo main, version 0, device-local). Left out: v2's cloud fields (`cloudPrinterId`, `cloudProvider`,
 * `connectionType: 'cloud'`; vendor services stay out of the MIT packages, ADR-084 decision 2), its vendor-SDK and
 * encoder-library hints (`nativeInterfaceType`, `printerModel`) and `emitEscPrintMode`. We call `fullReceiptRaster` `receiptAsImage`.
 * v2's schema defaults are kept as comments, not schema `default`s; a reader treats a missing field as its default.
 */
import { addRxPlugin, type MigrationStrategies, type RxCollection, type RxDatabase, type RxJsonSchema } from 'rxdb';
import { RxDBMigrationSchemaPlugin } from 'rxdb/plugins/migration-schema';
import { createLogger } from '../logging';
import { openMigratedCollection } from '../rxdb/open-migrated-collection';
import type { PrinterLanguage } from './escpos/commands';

export const PRINTER_PROFILES_COLLECTION = 'printer_profiles';

export interface PrinterProfile {
  id: string;
  /** User-assigned, e.g. "Front counter". */
  name: string;
  connectionType: 'system' | 'network' | 'bluetooth' | 'usb';
  /** Default `generic`. */
  vendor?: 'epson' | 'star' | 'generic';
  /** IP address, Bluetooth address or USB path. */
  address?: string;
  /** Default 9100. */
  port?: number;
  /** Default `esc-pos`. */
  language?: PrinterLanguage;
  /** Characters per line: 32 for 58 mm, 42, 48 or 64 for 80 mm. Default 42. */
  columns?: number;
  /** The encoder's code page name, e.g. `cp437`; absent lets the encoder choose. */
  codePage?: string;
  /** Default true. */
  autoCut?: boolean;
  /** Default false. */
  autoOpenDrawer?: boolean;
  /** Default `pin2` (drawer 1). */
  drawerConnector?: 'pin2' | 'pin5';
  isDefault?: boolean;
  /** A platform printer (the print dialog) that cannot be deleted. */
  isBuiltIn?: boolean;
  /** Print receipts as one drawn picture for scripts the printer has no letters for. Default false. Needs `drawReceipt` on the transport. */
  receiptAsImage?: boolean;
}

export const printerProfileSchema: RxJsonSchema<PrinterProfile> = {
  title: 'Printer profiles', version: 1, primaryKey: 'id', type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', maxLength: 36 },
    name: { type: 'string' },
    connectionType: { type: 'string', enum: ['system', 'network', 'bluetooth', 'usb'] },
    vendor: { type: 'string', enum: ['epson', 'star', 'generic'] },
    address: { type: 'string' },
    port: { type: 'integer' },
    language: { type: 'string', enum: ['esc-pos', 'star-prnt', 'star-line'] },
    columns: { type: 'integer' },
    codePage: { type: 'string' },
    autoCut: { type: 'boolean' },
    autoOpenDrawer: { type: 'boolean' },
    drawerConnector: { type: 'string', enum: ['pin2', 'pin5'] },
    isDefault: { type: 'boolean' },
    isBuiltIn: { type: 'boolean' },
    receiptAsImage: { type: 'boolean' },
  },
  required: ['id', 'name', 'connectionType'],
};

export function printerProfileCollection(): {
  readonly schema: RxJsonSchema<PrinterProfile>;
  readonly migrationStrategies: MigrationStrategies<PrinterProfile>;
} {
  addRxPlugin(RxDBMigrationSchemaPlugin);
  return { schema: printerProfileSchema, migrationStrategies: { 1: (doc) => doc } };
}

export type PrinterProfileCollection = RxCollection<PrinterProfile>;

export const printerProfilesLogger = createLogger('printer-profiles');
export const PRINTER_PROFILE_MIGRATION_CLOSE_WAIT_MS = 10_000;

export class PrinterProfileOpenClosedError extends Error {
  readonly code = 'PRINTER_PROFILE_OPEN_CLOSED';
  constructor(readonly databaseName: string) {
    super(`addPrinterProfileCollection: database ${databaseName} closed during the open; reopen it and open printer_profiles again`);
    this.name = 'PrinterProfileOpenClosedError';
  }
}

/** Resolves once all older profiles have migrated. A closing database rejects with `PrinterProfileOpenClosedError`. */
export function addPrinterProfileCollection(db: RxDatabase, closeWaitMs = PRINTER_PROFILE_MIGRATION_CLOSE_WAIT_MS): Promise<PrinterProfileCollection> {
  return openMigratedCollection<PrinterProfile>(db, { name: PRINTER_PROFILES_COLLECTION, creator: printerProfileCollection,
    label: 'addPrinterProfileCollection', logger: printerProfilesLogger, closedError: (name) => new PrinterProfileOpenClosedError(name) }, closeWaitMs);
}
