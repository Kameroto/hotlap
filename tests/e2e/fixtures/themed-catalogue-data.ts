import type { Product } from '../../../apps/web/types/product';
import { themedCatalogue, themedProductImage } from '../../../services/api/src/products/themed-catalogue';
import { catalogueProducts } from './catalogue-data';

const categories = [
  { id: 'themed-rccars', slug: 'rc-cars', name: 'RC Cars', sortOrder: 1, productCount: 2, description: null },
  { id: 'themed-batteries', slug: 'batteries-chargers', name: 'Batteries & Chargers', sortOrder: 2, productCount: 1, description: null },
  { id: 'themed-accessories', slug: '3d-printed-accessories', name: '3D Printed Accessories', sortOrder: 3, productCount: 1, description: null },
];

export const themedCategories = { categories, totalItems: categories.length };
export const themedProducts: Product[] = themedCatalogue.map((entry, index) => {
  const available = entry.category !== 'batteries-chargers';
  return {
    ...catalogueProducts[0],
    id: `00000000-0000-4000-8000-00000000090${index}`,
    name: entry.name, slug: entry.slug, sku: entry.sku, brand: ['MJX', 'WLtoys', 'HotLap Power', 'HotLap 3D'][index],
    category: categories.find(category => category.slug === entry.category)!,
    price: [12999, 11999, 3499, 899][index],
    compareAtPrice: null,
    stockQuantity: available ? 10 : 0,
    isInStock: available,
    isFeatured: true,
    createdAt: `2026-01-0${4 - index}T00:00:00.000Z`,
    images: [themedProductImage(entry, { id: `themed-image-${index}`, url: entry.legacyUrl,
      alt: entry.legacyAlt, sortOrder: 0, isPrimary: true })],
  };
});
