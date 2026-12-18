import type { Page } from '@playwright/test';

// Demo report fixtures use Date.now(). Sales opens on today in Pacific/Auckland, with no orders from midnight to 02:00.
// Pin the page to mid-afternoon on Wednesday 16 December 2026 at 14:30 NZDT (01:30 UTC). The newest order
// (two hours ago) then falls within the current store day, and older orders fall on that day or earlier.
// Use install because setFixedTime freezes Date.now() and keeps sheet animations from settling.
export const REPORTS_NOW = Date.parse('2026-12-16T01:30:00Z');

export async function pinReportsClock(page: Page): Promise<void> {
  await page.clock.install({ time: REPORTS_NOW });
}
