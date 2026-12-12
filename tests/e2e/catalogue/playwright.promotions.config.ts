import catalogueConfig from './playwright.catalogue.config';

export default {
  ...catalogueConfig,
  metadata: { catalogueProfile: 'promotions', acceptanceSurface: true, production: true },
  testMatch: 'promotions.acceptance.ts',
};
