// @vitest-environment jsdom
// What jsdom cannot prove: that a real browser opens its print dialog from the hidden frame, fires `afterprint`
// when it closes, lays the receipt out on the roll, or waits for real images. Those need a browser run.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildReceiptData, createOrderBuilder, createSystemPrintTransport, DEFAULT_RECEIPT_HTML_TEMPLATE, DEFAULT_RECEIPT_TEMPLATES,
  type PrintJob, renderReceiptHtml, renderStoreReceiptTemplate,
} from '../index';

const receipt: PrintJob = { id: 'r1', kind: 'receipt', html: '<!doctype html><html><body><p>Total 9.50</p></body></html>' };
const fast = { renderDelayMs: 0, imageTimeoutMs: 0, afterPrintTimeoutMs: 1_000, removeDelayMs: 0 };

/** Stubs `print()` on each print frame as it is appended; `onPrint` runs with the frame's window. */
function stubFramePrint(onPrint: (win: Window) => void) {
  const append = document.body.appendChild.bind(document.body);
  return vi.spyOn(document.body, 'appendChild').mockImplementation(<T extends Node>(node: T): T => {
    const appended = append(node);
    if (node instanceof HTMLIFrameElement) {
      const win = node.contentWindow!;
      vi.spyOn(win.document, 'write');
      win.focus = vi.fn();
      win.print = vi.fn(() => onPrint(win));
    }
    return appended;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('createSystemPrintTransport', () => {
  it.each([
    [48, 2.483], [32, 2.474], [64, 1.862], [16, 3.44], [40, 2.979],
  ])('T8: web print sizes a %i-character thermal receipt in millimetres', async (chars, size) => {
    const html = `<div data-receipt-chars="${chars}" style="width: ${chars}ch">Total €14,817.00</div>`;
    stubFramePrint((win) => {
      const doc = win.document;
      expect(doc.doctype?.name).toBe('html');
      expect(doc.querySelectorAll('style')).toHaveLength(1);
      const css = doc.querySelector('style')!.textContent!;
      expect(css.trim().replace(/\s+/g, ' ')).toBe(
        '@page { size: auto; margin: 0; } ' +
        'html, body { margin: 0; padding: 0; background: #fff; } ' +
        'body, body * { print-color-adjust: exact; -webkit-print-color-adjust: exact; } ' +
        `body > [data-receipt-chars] { font-size: ${size}mm !important; padding: 4mm 0 !important; margin: 0 auto; }`,
      );
      expect(doc.write).toHaveBeenCalledWith(`<!DOCTYPE html><style>${css}</style>${html}`);
      win.dispatchEvent(new Event('afterprint'));
    });
    await createSystemPrintTransport({ timing: fast }).print({ ...receipt, html });
  });

  const marked = '<div data-receipt-chars="48">Total</div>';
  it.each([
    ['an unmarked fragment', '<div>Total</div>', '<!DOCTYPE html><div>Total</div>'],
    ['a later marked div', `<p>First</p>${marked}`, `<!DOCTYPE html><p>First</p>${marked}`],
    ['a doctype document', ` \n<!doctype html>${marked}`, ` \n<!doctype html>${marked}`],
  ])('T9: web print preserves the existing document for %s', async (_, html, expected) => {
    stubFramePrint((win) => {
      expect(win.document.write).toHaveBeenCalledWith(expected);
      win.dispatchEvent(new Event('afterprint'));
    });
    await createSystemPrintTransport({ timing: fast }).print({ ...receipt, html });
  });

  it('T10: native print adds only the doctype to a marked fragment', async () => {
    const printHtml = vi.fn(async () => {});
    await createSystemPrintTransport({ printHtml }).print({ ...receipt, html: marked });
    expect(printHtml).toHaveBeenCalledWith(`<!DOCTYPE html>${marked}`);
  });

  const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p1', name: 'Mug', sku: 'MUG', unitPrice: { amount: 950, currency: 'USD' }, quantity: 1 });
  const order = builder.getSnapshot();
  const config = { storeName: 'Shop', awaitingStore: true };
  const sale = { kind: 'sent', order } as const;
  const template = { id: 't1', kind: 'receipt', title: 'Receipt', dataModel: 'tallyui' } as const;

  describe.each([['80mm', 2.483], ['58mm', 2.474]] as const)('web print on %s', (paper, size) => {
    it.each([
      ['T11: renderReceiptHtml', () => renderReceiptHtml(buildReceiptData(order, config), { paper })],
      ['T12: renderStoreReceiptTemplate', () => renderStoreReceiptTemplate(
        { ...template, engine: 'thermal', paper, body: DEFAULT_RECEIPT_TEMPLATES[paper] },
        sale, { config, pricesIncludeTax: false },
      )],
    ] as const)('%s sizes the awaiting line and receipt together', async (_, render) => {
      const html = render();
      stubFramePrint((win) => {
        const styles = win.document.querySelectorAll('style');
        expect(styles).toHaveLength(1);
        expect(styles[0]!.textContent!.trim().replace(/\s+/g, ' ')).toContain(
          `body > [data-receipt-chars] { font-size: ${size}mm !important; padding: 4mm 0 !important; margin: 0 auto; } ` +
          `body > [data-receipt-awaiting-store] { font: ${size}mm 'Courier New', Courier, monospace; padding-top: 4mm; text-align: center; }`,
        );
        win.dispatchEvent(new Event('afterprint'));
      });
      await createSystemPrintTransport({ timing: fast }).print({ ...receipt, html });
    });
  });

  it('T13: web print adds only the doctype to an A4 HTML receipt awaiting the store', async () => {
    const html = renderStoreReceiptTemplate(
      { ...template, engine: 'html', body: DEFAULT_RECEIPT_HTML_TEMPLATE }, sale, { config, pricesIncludeTax: false },
    );
    stubFramePrint((win) => {
      expect(win.document.write).toHaveBeenCalledWith(`<!DOCTYPE html>${html}`);
      win.dispatchEvent(new Event('afterprint'));
    });
    await createSystemPrintTransport({ timing: fast }).print({ ...receipt, html });
  });

  it.each([
    '<div>First</div>',
    '<p data-receipt-awaiting-store="">Awaiting store</p>',
    '<div data-receipt-awaiting-store="">Awaiting store</div><p>Second</p>',
  ])('T14: web print adds only the doctype to a marked div after %s', async (prefix) => {
    const html = prefix + marked;
    stubFramePrint((win) => {
      expect(win.document.write).toHaveBeenCalledWith(`<!DOCTYPE html>${html}`);
      win.dispatchEvent(new Event('afterprint'));
    });
    await createSystemPrintTransport({ timing: fast }).print({ ...receipt, html });
  });

  it('T15: web print keeps exactly four rules without the awaiting line', async () => {
    const html = renderReceiptHtml(buildReceiptData(order, { storeName: 'Shop' }), { paper: '80mm' });
    stubFramePrint((win) => {
      expect(win.document.write).toHaveBeenCalledWith(`<!DOCTYPE html><style>
@page { size: auto; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
body, body * { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
body > [data-receipt-chars] { font-size: 2.483mm !important; padding: 4mm 0 !important; margin: 0 auto; }
</style>${html}`);
      win.dispatchEvent(new Event('afterprint'));
    });
    await createSystemPrintTransport({ timing: fast }).print({ ...receipt, html });
  });

  it('on native, hands the HTML to the injected printHtml', async () => {
    const printHtml = vi.fn(async () => {});
    const transport = createSystemPrintTransport({ printHtml });
    expect(transport.name).toBe('system-print-native');
    await transport.print(receipt);
    expect(printHtml).toHaveBeenCalledWith(receipt.html);
    expect(document.getElementById('tallyui-print-frame')).toBeNull();
  });

  it('rejects a native failure as a failed PrintError', async () => {
    const transport = createSystemPrintTransport({ printHtml: () => Promise.reject(new Error('cancelled by OS')) });
    await expect(transport.print(receipt)).rejects.toMatchObject({ name: 'PrintError', code: 'failed', message: 'cancelled by OS' });
  });

  it('rejects a job with no HTML as unsupported', async () => {
    const printHtml = vi.fn(async () => {});
    await expect(createSystemPrintTransport({ printHtml }).print({ id: 'raw', kind: 'test', bytes: new Uint8Array([0x1b]) }))
      .rejects.toMatchObject({ code: 'unsupported' });
    expect(printHtml).not.toHaveBeenCalled();
  });

  it('on web, writes the HTML into a hidden frame, prints it and resolves on afterprint', async () => {
    let printedText: string | undefined;
    const append = stubFramePrint((win) => {
      printedText = win.document.body.textContent ?? undefined;
      win.dispatchEvent(new Event('afterprint'));
    });
    const transport = createSystemPrintTransport({ timing: fast });
    expect(transport.name).toBe('system-print-web');
    await transport.print(receipt);
    expect(append).toHaveBeenCalledTimes(1);
    expect(printedText).toBe('Total 9.50');
    const frame = append.mock.calls[0][0] as HTMLIFrameElement;
    expect(frame.id).toBe('tallyui-print-frame');
    expect(frame.style.width).toBe('0px');
    await vi.waitFor(() => expect(frame.isConnected).toBe(false));
  });

  it('settles after the fallback timeout when afterprint never fires', async () => {
    vi.useFakeTimers();
    stubFramePrint(() => {});
    const printing = createSystemPrintTransport({ timing: { ...fast, afterPrintTimeoutMs: 60_000 } }).print(receipt);
    let done = false;
    void printing.then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done).toBe(true);
  });

  it('rejects as failed when print() throws', async () => {
    stubFramePrint(() => { throw new Error('blocked'); });
    await expect(createSystemPrintTransport({ timing: fast }).print(receipt))
      .rejects.toMatchObject({ code: 'failed', message: 'blocked' });
  });

  it('ST-G4a: on web, a fragment with no doctype prints in standards mode', async () => {
    let mode: string | undefined;
    let doctype: string | undefined;
    stubFramePrint((win) => {
      mode = win.document.compatMode;
      doctype = win.document.doctype?.name;
      win.dispatchEvent(new Event('afterprint'));
    });
    await createSystemPrintTransport({ timing: fast })
      .print({ id: 'f1', kind: 'receipt', html: '<article style="font-size:14px"><table><tbody><tr><td>x</td></tr></tbody></table></article>' });
    expect(mode).toBe('CSS1Compat');
    expect(doctype).toBe('html');
  });

  it('ST-G4b: on native, a fragment gains a doctype and a document that has one is passed as given', async () => {
    const printHtml = vi.fn(async () => {});
    const transport = createSystemPrintTransport({ printHtml });
    await transport.print({ id: 'f1', kind: 'receipt', html: '<p>x</p>' });
    expect(printHtml).toHaveBeenLastCalledWith('<!DOCTYPE html><p>x</p>');
    for (const html of [receipt.html!, `  \n<!DOCTYPE HTML>${receipt.html!.slice('<!doctype html>'.length)}`]) {
      await transport.print({ ...receipt, html });
      expect(printHtml).toHaveBeenLastCalledWith(html);
    }
  });
});
