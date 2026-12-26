import type { SyncContext } from '@tallyui/core';

/** The versions a WooCommerce store runs, for an app's "Copy debug info" text, and the site's own time zone. */
export interface WooSiteInfo {
  /** The WordPress version. */
  wordpress?: string;
  /** The WooCommerce version. */
  woocommerce?: string;
  /** The WCPOS Free plugin's version. */
  wcpos?: string;
  /** The WCPOS Pro plugin's version. */
  wcposPro?: string;
  /** The site's time zone, as `StoreSettings.timezone`; absent when the site sends none this device can use. */
  timezone?: string;
}

/** An offset as a zone name `Intl.DateTimeFormat` takes. The sign of an `Etc/GMT` zone is inverted: UTC+4 is `Etc/GMT-4`. */
function offsetZone(negative: boolean, hours: number, minutes: number): string {
  if (hours === 0 && minutes === 0) return 'UTC';
  if (minutes === 0) return `Etc/GMT${negative ? '+' : '-'}${hours}`;
  return `${negative ? '-' : '+'}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function namedZone(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  const offset = /^(?:UTC|GMT)?([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(text);
  return offset ? offsetZone(offset[1] === '-', Number(offset[2]), Number(offset[3] ?? 0)) : text;
}

/** WordPress's `gmt_offset`: hours, as a number or as text, with a fraction for a half or quarter hour. */
function gmtOffsetZone(value: unknown): string | undefined {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return undefined;
  const minutes = Math.round(Number(value) * 60);
  if (!Number.isFinite(minutes)) return undefined;
  return offsetZone(minutes < 0, Math.floor(Math.abs(minutes) / 60), Math.abs(minutes) % 60);
}

function usableZone(timeZone: string | undefined): timeZone is string {
  // A negative offset under one hour (`-00:30`) is never taken, even where Intl accepts it.
  if (!timeZone || timeZone.startsWith('-00:')) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * The first zone this device can use, in WCPOS v2's order (use-store-day.ts, resolveDayTimezone): the store's `timezone`,
 * the site's `timezone_string`, the site's `gmt_offset`. Undefined when none is usable: a wrong zone is worse than none.
 */
export function wooTimezone(store: { timezone?: unknown } | undefined, site: { timezone_string?: unknown; gmt_offset?: unknown } | undefined): string | undefined {
  return [namedZone(store?.timezone), namedZone(site?.timezone_string), gmtOffsetZone(site?.gmt_offset)].find(usableZone);
}

/** Reads the public `GET <base>/site`. Undefined when the store cannot be read; it never throws. */
export async function readWooSiteInfo(context: SyncContext): Promise<WooSiteInfo | undefined> {
  try {
    const response = await (context.fetch ?? globalThis.fetch)(`${context.baseUrl}/site`, {
      method: 'GET', headers: context.headers, signal: context.signal,
    });
    if (!response.ok) return undefined;
    const site = await response.json();
    if (!site || typeof site !== 'object' || Array.isArray(site)) return undefined;
    const info: WooSiteInfo = {};
    for (const [key, value] of [
      ['wordpress', site.wp_version], ['woocommerce', site.wc_version], ['wcpos', site.wcpos_version], ['wcposPro', site.wcpos_pro_version],
      ['timezone', wooTimezone(undefined, site)],
    ] as const) {
      if (typeof value === 'string' && value.trim() !== '') info[key] = value.trim();
    }
    return info;
  } catch {
    return undefined;
  }
}
