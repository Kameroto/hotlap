import { defineConfig } from '@playwright/test';
import detailConfig from './playwright.product-detail.config';

export default defineConfig({
  ...detailConfig,
  metadata: { ...detailConfig.metadata, cartRegression: true },
  testMatch: 'cart.cart.ts',
});
