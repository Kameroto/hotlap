import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import isolated from './playwright.catalogue.config';

export default defineConfig({
  ...isolated,
  testDir: path.resolve(__dirname, '..'),
  testMatch: [
    'catalogue-query.spec.ts', 'chromium-smoke.spec.ts', 'navigation-keyboard.spec.ts',
    'overflow-detector.spec.ts', 'responsive-overflow.spec.ts',
  ],
  metadata: { acceptanceSurface: true },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
