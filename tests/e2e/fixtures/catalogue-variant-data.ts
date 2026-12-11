import type { ProductVariant } from '../../../apps/web/types/product';
import { paginationProducts } from './catalogue-pagination-data';

const base = paginationProducts[0];
export const blue: ProductVariant = {
  id: '00000000-0000-4000-8000-000000008001', sku: 'E2E-VARIANT-BLUE',
  colourName: 'Blue', colourHex: '#2458DB', stockQuantity: 2, price: base.price,
  images: [{ id: 'fixture-blue-image', url: '/products/adjustable-rc-car-stand-01-primary.webp', alt: 'Blue fixture image', isPrimary: true, sortOrder: 0 }],
};
export const white: ProductVariant = {
  id: '00000000-0000-4000-8000-000000008002', sku: 'E2E-VARIANT-WHITE',
  colourName: 'White', colourHex: '#FFFFFF', stockQuantity: 1, price: 1750.25, images: [],
};
export const variantProduct = {
  ...base, sku: blue.sku, images: blue.images, stockQuantity: blue.stockQuantity,
  hasVariants: true, selectedVariantId: blue.id, variantColour: blue.colourName, variants: [blue, white],
};
export const variantProducts = paginationProducts.map((product, index) => index === 0 ? variantProduct
  : index === 3 ? { ...product, stockQuantity: 0, isInStock: false } : product);
