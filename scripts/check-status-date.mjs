#!/usr/bin/env node
// Fails when the "What works today" page was last checked over six weeks ago.
// Run weekly by .github/workflows/status-page-date.yml, never in PR CI.
// Node built-ins only: that workflow runs no install.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const STATUS_PAGE = 'apps/web/content/docs/status.mdx';
const MAX_AGE_DAYS = 42;
const DAY_MS = 24 * 60 * 60 * 1000;

export function statusPageAgeDays(page, today) {
  const dates = [...page.matchAll(/Checked on (\d{4}-\d{2}-\d{2})\b/g)].map((match) => match[1]);
  if (dates.length !== 1) {
    throw new Error(`Expected exactly one "Checked on YYYY-MM-DD", found ${dates.length}`);
  }
  const checked = new Date(`${dates[0]}T00:00:00Z`);
  // Date rolls 2026-02-30 over to March, so compare the date it made with the one written.
  if (Number.isNaN(checked.getTime()) || checked.toISOString().slice(0, 10) !== dates[0]) {
    throw new Error(`"Checked on ${dates[0]}" is not a real calendar date`);
  }
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const age = (todayUtc - checked.getTime()) / DAY_MS;
  if (age < 0) throw new Error(`"Checked on ${dates[0]}" is in the future`);
  return age;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const age = statusPageAgeDays(readFileSync(STATUS_PAGE, 'utf8'), new Date());
  if (age > MAX_AGE_DAYS) {
    console.error(`${STATUS_PAGE} was checked ${age} days ago; check every cell against the three apps and update the date (limit ${MAX_AGE_DAYS} days).`);
    process.exitCode = 1;
  } else {
    console.log(`${STATUS_PAGE} was checked ${age} days ago (limit ${MAX_AGE_DAYS} days).`);
  }
}
