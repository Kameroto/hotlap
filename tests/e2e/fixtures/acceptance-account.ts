import type { OrderDetails } from '../../../apps/web/types/order';

export const acceptanceOrderId = '00000000-0000-4000-8000-000000000942';
export const acceptanceOrder = {
  id: acceptanceOrderId,
  orderNumber: 'E2E-ACCEPTANCE-942',
  status: 'DELIVERED',
  paymentStatus: 'PAID',
  paymentMethod: 'CASH_ON_DELIVERY',
  shippingMethod: 'STANDARD',
  totalQuantity: 2,
  total: 799,
  placedAt: '2026-01-04T09:00:00.000Z',
  updatedAt: '2026-01-07T09:00:00.000Z',
  items: [{
    id: '00000000-0000-4000-8000-000000000943', productId: null,
    productName: 'E2E Detail Discount', productSlug: 'e2e-detail-discount', sku: 'E2E-DETAIL-1',
    quantity: 2, unitPrice: 300, lineTotal: 600, productImageUrl: null, productImageAlt: 'Synthetic product',
  }],
  customerEmail: 'detail-fixture@example.invalid',
  customerPhone: '0000000000',
  customerName: 'Detail Fixture',
  deliveryAddress: {
    recipientName: 'Detail Fixture', phone: '0000000000', addressLine1: 'Fictional Test Lane',
    addressLine2: null, city: 'Test City', state: 'Maharashtra', postalCode: '000000', country: 'IN',
  },
  subtotal: 600, discountAmount: 0, shippingCost: 199, taxAmount: 0, coupon: null, notes: null,
  confirmedAt: '2026-01-04T10:00:00.000Z', shippedAt: '2026-01-05T09:00:00.000Z',
  deliveredAt: '2026-01-07T09:00:00.000Z', cancelledAt: null, createdAt: '2026-01-04T09:00:00.000Z',
} satisfies OrderDetails;
