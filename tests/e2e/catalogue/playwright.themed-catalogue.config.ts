import catalogueConfig from './playwright.catalogue.config';

export default {
  ...catalogueConfig,
  metadata: { catalogueProfile: 'themed', acceptanceSurface: true, production: true },
  testMatch: 'themed-catalogue.acceptance.ts',
};
