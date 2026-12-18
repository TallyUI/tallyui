/**
 * A `PrintTransport` that writes bytes in the profile's `language` (ESC/POS, StarPRNT or Star Line Mode) to a sink
 * the app supplies (WebUSB, WebSerial, a TCP socket, Bluetooth); the pos package ships the Epson ePOS and Star WebPRNT web sinks (`networkSinkFor`). It holds no
 * device code; ADR-084 decision 2 keeps vendor SDKs out of the MIT packages. Run it
 * through `createPrintQueue`, like the system transport, so one printer prints one job at a time. A `job.bytes` job is
 * written as is, so the app encodes it in the profile's language (`encodeThermalTemplate(…, { language })`).
 */
import type { ReceiptTemplateOptions } from '../../receipt-template/template-data';
import type { PrinterProfile } from '../printer-profiles';
import { PrintError, toPrintError, type PrintJob, type PrintTransport } from '../types';
import { encodeEscPos } from './encode';

/** Where the ESC/POS bytes go. A `write` that rejects with a `PrintError` keeps its code (`unsupported` for a device it cannot print to); any other rejection is a `failed` PrintError. */
export interface EscPosSink {
  write(bytes: Uint8Array): Promise<void>;
}

export interface EscPosTransportOptions {
  sink: EscPosSink;
  profile: PrinterProfile;
  format?: Pick<ReceiptTemplateOptions, 'formatMoney' | 'formatDate' | 'paymentLabel' | 'locale'>;
}

export function createEscPosTransport({ sink, profile, format }: EscPosTransportOptions): PrintTransport {
  return {
    name: 'escpos',
    async print(job: PrintJob) {
      // The profile's documented defaults: 42 columns, cut on, drawer off, pin 2.
      const bytes = job.bytes ?? (job.receipt && encodeEscPos(job.receipt, {
        ...format,
        columns: profile.columns ?? 42,
        codePage: profile.codePage,
        cut: profile.autoCut ?? true,
        openDrawer: profile.autoOpenDrawer ?? false,
        drawerConnector: profile.drawerConnector ?? 'pin2',
        language: profile.language,
      }));
      if (!bytes) throw new PrintError('unsupported', `ESC/POS prints bytes or a receipt; job ${job.id} has neither`);
      try {
        await sink.write(bytes);
      } catch (error) {
        throw toPrintError(error);
      }
    },
  };
}
