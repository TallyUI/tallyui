import { describe, expect, it, vi } from 'vitest';
import type { SyncContext } from '@tallyui/core';
import { readWooSiteInfo } from './index';
import { wooTimezone } from './site-info';

const contextWith = (fetch: typeof globalThis.fetch): SyncContext => ({
  connectorId: 'woocommerce', baseUrl: 'https://site.test/wp-json/wcpos/v2',
  headers: { Authorization: 'Bearer site-token' }, signal: new AbortController().signal, fetch,
});
const read = (body: unknown, status = 200) => readWooSiteInfo(contextWith(async () => Response.json(body, { status })));

describe('wooTimezone', () => {
  it('Z1: the store zone wins over both site fields, and a zone name over the offset', () => {
    const site = { timezone_string: 'America/New_York', gmt_offset: '2' };
    expect(wooTimezone({ timezone: ' Europe/Madrid ' }, site)).toBe('Europe/Madrid');
    expect(wooTimezone({ timezone: ' ' }, site)).toBe('America/New_York');
  });

  it.each([[4, 'Etc/GMT-4'], [-5, 'Etc/GMT+5'], [0, 'UTC'], ['0', 'UTC'], ['-3.5', '-03:30'], [5.75, '+05:45']])('Z4: gmt_offset %j is %s', (gmt_offset, zone) => {
    expect(wooTimezone(undefined, { timezone_string: '', gmt_offset })).toBe(zone);
  });

  it('Z4: gmt_offset -5 shows 12:00Z as 07:00', () => {
    const timeZone = wooTimezone(undefined, { gmt_offset: -5 });
    expect(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date('2026-01-15T12:00:00Z'))).toBe('07:00');
  });

  it.each([['+04:00', 'Etc/GMT-4'], ['UTC+4', 'Etc/GMT-4'], ['-03:30', '-03:30'], ['GMT-5', 'Etc/GMT+5'], ['+0530', '+05:30'], ['UTC+0', 'UTC']])('Z5: the store offset %s is %s', (timezone, zone) => {
    expect(wooTimezone({ timezone }, undefined)).toBe(zone);
  });

  it.each(['Mars/Base', '-00:30', '+15:00', '+04:75', 7, null])('Z6: skips the unusable store zone %j', (timezone) => {
    expect(wooTimezone({ timezone }, { timezone_string: 'Europe/Paris' })).toBe('Europe/Paris');
    expect(wooTimezone({ timezone }, {})).toBeUndefined();
  });

  it.each([null, '', ' ', 'abc', true, Infinity, undefined])('Z8: gmt_offset %j is no zone', (gmt_offset) => {
    expect(wooTimezone({ timezone: '' }, { timezone_string: '', gmt_offset })).toBeUndefined();
  });
});

describe('readWooSiteInfo', () => {
  const site = {
    wp_version: '6.9', wc_version: ' 10.4.2 ', wcpos_version: '2.0.11', wcpos_pro_version: '2.0.9', timezone_string: 'Europe/Madrid', gmt_offset: '1',
  };

  it('V1: reads every version and the site zone with one GET of /site', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(site));
    const context = contextWith(fetch);
    expect(await readWooSiteInfo(context)).toStrictEqual({
      wordpress: '6.9', woocommerce: '10.4.2', wcpos: '2.0.11', wcposPro: '2.0.9', timezone: 'Europe/Madrid',
    });
    expect(fetch.mock.calls).toEqual([[`${context.baseUrl}/site`, { method: 'GET', headers: context.headers, signal: context.signal }]]);
  });

  it('V2: leaves the keys of missing versions out', async () => {
    const { wc_version: _wc, wcpos_pro_version: _pro, ...rest } = site;
    expect(await read(rest)).toStrictEqual({ wordpress: '6.9', wcpos: '2.0.11', timezone: 'Europe/Madrid' });
  });

  it('V3: leaves out a version that is a number, empty or missing', async () => {
    expect(await read({ wp_version: 6.9, wc_version: '', wcpos_version: ' ' })).toStrictEqual({});
  });

  it('V4: gives undefined for HTTP 500, a 401, an array body, a null body, bad JSON and a thrown fetch', async () => {
    expect(await read(site, 500)).toBeUndefined();
    expect(await read(site, 401)).toBeUndefined();
    expect(await read([site])).toBeUndefined();
    expect(await read(null)).toBeUndefined();
    expect(await readWooSiteInfo(contextWith(async () => new Response('<html>')))).toBeUndefined();
    expect(await readWooSiteInfo(contextWith(async () => { throw new TypeError('Network unavailable'); }))).toBeUndefined();
  });
});
