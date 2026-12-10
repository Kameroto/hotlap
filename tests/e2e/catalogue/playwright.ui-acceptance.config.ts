import { defineConfig } from '@playwright/test';
import isolated from './playwright.cart.config';

export default defineConfig({
  ...isolated,
  metadata: { ...isolated.metadata, acceptanceSurface: true, production: true },
  testMatch: ['ui-acceptance.acceptance.ts', 'storefront-enhancements.acceptance.ts', 'direct-checkout.acceptance.ts'],
});
