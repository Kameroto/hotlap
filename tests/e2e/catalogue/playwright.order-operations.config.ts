import { defineConfig } from '@playwright/test';
import acceptance from './playwright.ui-acceptance.config';

export default defineConfig({ ...acceptance, testMatch: 'order-operations.acceptance.ts' });
