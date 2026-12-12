import type { Product, ProductVariant } from '../../../apps/web/types/product';
import { themedCategories, themedProducts } from './themed-catalogue-data';

const entries = [
  ['MJX Hyper Go 14304', 'mjx-hyper-go-14304', 'HL-MJX-14304', 'MJX', 15499],
  ['MJX Hyper Go 16208', 'mjx-hyper-go-16208', 'HL-MJX-16208', 'MJX', 9999],
  ['WLtoys 144001', 'wltoys-144001', 'HL-WLT-144001', 'WLtoys', 11999],
  ['UDI 1601', 'udi-1601', 'HL-UDI-1601', 'UDI', 6499],
  ['FMS FCX24 Power Wagon', 'fms-fcx24-power-wagon', 'HL-FMS-FCX24-PW', 'FMS', 14999],
] as const;

const newProducts = entries.map(([name, slug, sku, brand, price], index): Product => {
  const id = `00000000-0000-4000-8000-00000000091${index}`;
  const image = (colour = '') => ({
    id: id + colour, url: `/products/themed/${slug}${colour ? '-' + colour.toLowerCase() : ''}.webp`,
    alt: `Development image of ${name}${colour ? ' in ' + colour.toLowerCase() : ''}`, isPrimary: true, sortOrder: 0,
  });
  const variants: ProductVariant[] = index === 4 ? [] : ['Blue', 'White'].map((colourName, position) => ({
    id: `00000000-0000-4000-8000-00000000092${index * 2 + position}`,
    sku: `${sku}-${colourName.toUpperCase()}`, colourName, colourHex: position ? '#F5F5F5' : '#2456C2',
    stockQuantity: position ? (index === 0 ? 0 : 1) : 2,
    price: index === 3 && position ? price + 100 : price, images: [image(colourName)],
  }));
  const offer = variants[0];
  return {
    ...themedProducts[0], id, name, slug, sku: offer?.sku ?? sku, brand, price,
    stockQuantity: offer?.stockQuantity ?? 10, hasVariants: !!offer, variants,
    selectedVariantId: offer?.id ?? null, variantColour: offer?.colourName ?? null,
    images: offer?.images ?? [image()], shortDescription: 'Synthetic development listing',
    isFeatured: false, createdAt: '2026-12-11T00:00:00.000Z',
  };
});

export const expandedProducts = [
  ...themedProducts.map(product => ({ ...product, stockQuantity: 10, isInStock: true })), ...newProducts,
];

export const expandedCategories = {
  ...themedCategories,
  categories: themedCategories.categories.map(category => ({
    ...category, productCount: expandedProducts.filter(product => product.category.slug === category.slug).length,
  })),
};

export const expandedArtwork = expandedProducts.flatMap(product => [
  `/images/hero/${product.slug}.webp`, `/products/themed/${product.slug}.webp`,
  ...(product.variants ?? []).flatMap(variant => variant.images.map(image => image.url)),
]);
