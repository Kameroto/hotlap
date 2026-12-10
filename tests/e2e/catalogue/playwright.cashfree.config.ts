import { defineConfig } from '@playwright/test';
import acceptance from './playwright.ui-acceptance.config';

export default defineConfig({
  ...acceptance,
  testMatch: ['cashfree.acceptance.ts', 'ui-acceptance.acceptance.ts'],
  grep: /Cashfree|mocked checkout success/,
});
