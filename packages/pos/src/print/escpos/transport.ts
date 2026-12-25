/**
 * A `PrintTransport` that writes bytes in the profile's `language` (ESC/POS, StarPRNT or Star Line Mode) to a sink
 * the app supplies (WebUSB, WebSerial, a TCP socket, Bluetooth); the pos package ships the Epson ePOS and Star WebPRNT web sinks (`networkSinkFor`). It holds no
 * device code; ADR-084 decision 2 keeps vendor SDKs out of the MIT packages. Run it
 * through `createPrintQueue`, like the system transport, so one printer prints one job at a time. A `job.bytes` job is
 * written as is, so the app encodes it in the profile's language (`encodeThermalTemplate(…, { language })`).
 */
import { renderReceiptHtml } from '../../receipt-template/render-receipt';
import type { ReceiptTemplateOptions } from '../../receipt-template/template-data';
import type { PrinterProfile } from '../printer-profiles';
import { PrintError, toPrintError, type PrintJob, type PrintTransport } from '../types';
import { encodeEscPos } from './encode';
import { maxImageDots, THERMAL_IMAGE_DOTS } from './raster';
import { encodeReceiptImage, type DrawReceipt } from './receipt-image';

// A stalled drawing must not hold up the printer's queue for more than 10 seconds.
const DRAW_RECEIPT_TIMEOUT_MS = 10_000;

/** Where the ESC/POS bytes go. A `write` that rejects with a `PrintError` keeps its code (`unsupported` for a device it cannot print to); any other rejection is a `failed` PrintError. */
export interface EscPosSink {
  write(bytes: Uint8Array): Promise<void>;
}

export interface EscPosTransportOptions {
  sink: EscPosSink;
  // receiptAsImage moves into PrinterProfile when the setting is stored.
  profile: PrinterProfile & { receiptAsImage?: boolean };
  drawReceipt?: DrawReceipt;
  format?: Pick<ReceiptTemplateOptions, 'formatMoney' | 'formatDate' | 'paymentLabel' | 'locale'>;
}

export function createEscPosTransport({ sink, profile, format, drawReceipt }: EscPosTransportOptions): PrintTransport {
  return {
    name: 'escpos',
    async print(job: PrintJob) {
      let bytes = job.bytes;
      if (!bytes && job.receipt) {
        const options = {
          columns: profile.columns ?? 42,
          cut: profile.autoCut ?? true,
          openDrawer: profile.autoOpenDrawer ?? false,
          drawerConnector: profile.drawerConnector ?? 'pin2',
          language: profile.language,
        };
        if (profile.receiptAsImage === true) {
          const refusal = `The receipt was not printed on ${profile.name}: `;
          if (!drawReceipt) throw new PrintError('unsupported', refusal + 'this app cannot draw a receipt as an image.');
          const widthDots = maxImageDots(options.columns);
          const paper = widthDots === THERMAL_IMAGE_DOTS.narrow ? '58mm' : '80mm';
          let timer: ReturnType<typeof setTimeout> | undefined;
          let pixels;
          try {
            const html = renderReceiptHtml(job.receipt, { ...format, paper });
            const timeout = new Promise<void>((resolve) => {
              timer = setTimeout(resolve, DRAW_RECEIPT_TIMEOUT_MS);
            });
            pixels = await Promise.race([drawReceipt(html, { widthDots, paper }), timeout]);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            throw new PrintError('failed', refusal + `drawing it as an image failed (${message}).`, { cause: error });
          } finally {
            clearTimeout(timer);
          }
          if (!pixels) throw new PrintError('failed', refusal + 'drawing it as an image took longer than 10 seconds.');
          bytes = encodeReceiptImage(pixels, options);
          if (!bytes) throw new PrintError('failed', refusal + 'the drawn image was empty.');
        } else {
          bytes = encodeEscPos(job.receipt, { ...format, ...options, codePage: profile.codePage });
        }
      }
      if (!bytes) throw new PrintError('unsupported', `ESC/POS prints bytes or a receipt; job ${job.id} has neither`);
      try {
        await sink.write(bytes);
      } catch (error) {
        throw toPrintError(error);
      }
    },
  };
}
