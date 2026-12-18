import { mkdirSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { test } from '@playwright/test';

// Use the same opt-in for tracked screenshots as products-screen T6.
export const RETAKE_PARITY_SHOTS = process.env.TALLYUI_SHOTS === '1';

// Save each shot in the test's output folder unless retaking it in the tracked directory.
export function parityShot(trackedPath: string): string {
  if (!RETAKE_PARITY_SHOTS) return test.info().outputPath(basename(trackedPath));
  mkdirSync(dirname(trackedPath), { recursive: true });
  return trackedPath;
}
