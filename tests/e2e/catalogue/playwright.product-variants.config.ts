import catalogueConfig from './playwright.catalogue.config';

export default {
  ...catalogueConfig,
  metadata: { catalogueProfile: 'variants', acceptanceSurface: true, production: true },
  testMatch: 'product-variants.acceptance.ts',
};
