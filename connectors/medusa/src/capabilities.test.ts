import { describe, it, expect, vi } from 'vitest';
import { SignInError } from '@tallyui/core';
import { readCapabilities } from './capabilities';

function fetchReturning(body: unknown, status = 200) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
}

describe('readCapabilities', () => {
  it('M9 reads the payment.outcomes contract', async () => {
    const fetch = fetchReturning({ contracts: { 'payment.outcomes': [1] } });
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toStrictEqual({ orderCreate: 1, paymentOutcomes: 1 });
  });

  it('reads contracts.register into capabilities.register', async () => {
    const fetch = fetchReturning({ contracts: { 'order.create': [1], register: [1] } });
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toStrictEqual({ orderCreate: 1, register: 1 });
  });

  it('reads the top-level taxRounding beside contracts (#287)', async () => {
    const fetch = fetchReturning({ contracts: { 'order.create': [1, 2] }, taxRounding: { granularity: 'per_line_items', mode: 'half_up' } });
    await expect(readCapabilities('https://medusa.test', {}, { fetch }))
      .resolves.toStrictEqual({ orderCreate: 2, taxRounding: { granularity: 'per_line_items', mode: 'half_up' } });
  });

  it('omits register when the contract is absent', async () => {
    const fetch = fetchReturning({ contracts: { 'order.create': [1, 2] } });
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toStrictEqual({ orderCreate: 2 });
  });

  it('reads the highest valid register version and omits an invalid list', async () => {
    const fetch = fetchReturning({ contracts: { register: [0, '4', 1, 3, 2.5, -1, Number.MAX_SAFE_INTEGER + 1] } });
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toStrictEqual({ orderCreate: 1, register: 3 });
    for (const register of [[], [0, '1', -1, 1.5], null, 1]) {
      await expect(readCapabilities('https://medusa.test', {}, { fetch: fetchReturning({ contracts: { register } }) }))
        .resolves.toStrictEqual({ orderCreate: 1 });
    }
  });

  it('reads [1, 2, 3] as orderCreate 3', async () => {
    const fetch = fetchReturning({ contracts: { 'order.create': [1, 2, 3] } });
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toEqual({ orderCreate: 3 });
  });

  it('gives the max of the supported versions', async () => {
    const fetch = fetchReturning({ contracts: { 'order.create': [1, 2] } });
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toEqual({ orderCreate: 2 });
  });

  it('gives the only supported version', async () => {
    const fetch = fetchReturning({ contracts: { 'order.create': [1] } });
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toEqual({ orderCreate: 1 });
  });

  it('gives 1 on a 404 (an old plugin)', async () => {
    const fetch = fetchReturning({}, 404);
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toEqual({ orderCreate: 1 });
  });

  it('gives 1 on a 200 without contracts', async () => {
    const fetch = fetchReturning({ ok: true });
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toEqual({ orderCreate: 1 });
  });

  it('gives undefined (unknown) on a 2xx non-JSON body', async () => {
    const fetch = vi.fn(async () => new Response('not json', { status: 200 }));
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toBeUndefined();
  });

  it('gives undefined (unknown) on a 2xx null JSON body', async () => {
    const fetch = fetchReturning(null);
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toBeUndefined();
  });

  it('gives undefined (unknown) on a malformed taxRounding', async () => {
    const fetch = fetchReturning({ contracts: { 'order.create': [1, 2] }, taxRounding: { granularity: 'bogus' } });
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toBeUndefined();
  });

  it('gives 1 when the list has no valid positive safe integers', async () => {
    const fetch = fetchReturning({ contracts: { 'order.create': ['2', 2.5, -1] } });
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toEqual({ orderCreate: 1 });
  });

  it('gives undefined (unknown) on a network error', async () => {
    const fetch = vi.fn(async () => { throw new TypeError('fetch failed'); });
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toBeUndefined();
  });

  it('gives undefined (unknown) on a 500', async () => {
    const fetch = fetchReturning({}, 500);
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toBeUndefined();
  });

  it('throws SignInError on a 401, never version 1', async () => {
    const fetch = fetchReturning({}, 401);
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).rejects.toBeInstanceOf(SignInError);
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).rejects.toMatchObject({ code: 'invalid_credentials' });
  });

  it('reads with a GET carrying the given Authorization header', async () => {
    const fetch = fetchReturning({ contracts: { 'order.create': [1] } });
    await readCapabilities('https://medusa.test', { Authorization: 'Bearer tok' }, { fetch });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://medusa.test/tally/v1/info');
    expect(init?.method).toBe('GET');
    expect(init?.headers).toEqual({ Authorization: 'Bearer tok' });
  });

  it('M1: reads cashRounding: true into capabilities.cashRounding (#1526)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const [body, expected] of [
      [{}, { orderCreate: 1 }],
      [{ cashRounding: true }, { orderCreate: 1, cashRounding: true }],
      [{ cashRounding: true, contracts: { 'order.create': [1, 2, 3] } }, { orderCreate: 3, cashRounding: true }],
    ]) {
      const fetch = fetchReturning(body);
      await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toStrictEqual(expected);
    }
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('M2: ignores a malformed cashRounding with one warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const cashRounding of [false, 'true', 1, { v: 1 }, [], null]) {
      const fetch = fetchReturning({ cashRounding });
      await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toStrictEqual({ orderCreate: 1 });
      expect(warn).toHaveBeenCalledExactlyOnceWith('@tallyui/connector-medusa: ignoring a malformed cashRounding');
      warn.mockClear();
    }
    warn.mockRestore();
  });

  it('M3: a malformed taxRounding stays unknown with cashRounding declared', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetch = fetchReturning({ cashRounding: true, taxRounding: { granularity: 'bogus' } });
    await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('malformed taxRounding'));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('ignoring a malformed cashRounding'));
    warn.mockRestore();
  });

  it('M4: reads chargeTaxMode: true into capabilities.chargeTaxMode (#1591)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const [body, expected] of [
      [{}, { orderCreate: 1 }],
      [{ chargeTaxMode: true }, { orderCreate: 1, chargeTaxMode: true }],
      [
        { chargeTaxMode: true, cashRounding: true, contracts: { 'order.create': [1, 2, 3] } },
        { orderCreate: 3, chargeTaxMode: true, cashRounding: true },
      ],
    ]) {
      const fetch = fetchReturning(body);
      await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toStrictEqual(expected);
    }
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('M5: warns once for malformed chargeTaxMode and preserves cashRounding', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const chargeTaxMode of [false, 'yes', 1, { v: 1 }, [], null]) {
      const fetch = fetchReturning({ chargeTaxMode, cashRounding: true });
      await expect(readCapabilities('https://medusa.test', {}, { fetch })).resolves.toStrictEqual({ orderCreate: 1, cashRounding: true });
      expect(warn).toHaveBeenCalledExactlyOnceWith('@tallyui/connector-medusa: ignoring a malformed chargeTaxMode');
      warn.mockClear();
    }
    warn.mockRestore();
  });

  it.each([[{ paymentWithoutSession: 1 }], [{}]])('NS12 reads /info %j as that capability and no other (ADR-107)', async (body) => {
    await expect(readCapabilities('https://medusa.test', {}, { fetch: fetchReturning(body) })).resolves.toStrictEqual({ orderCreate: 1, ...body });
  });
});
