export type OrderStatus =
  | "PENDING"
  | "CONFIRMED"
  | "PROCESSING"
  | "PACKED"
  | "SHIPPED"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED"
  | "REFUNDED";

export type PaymentStatus =
  | "PENDING"
  | "AUTHORIZED"
  | "PAID"
  | "FAILED"
  | "REFUNDED"
  | "PARTIALLY_REFUNDED";

export type PaymentMethod =
  | "CASH_ON_DELIVERY"
  | "ONLINE"
  | "UPI"
  | "CARD"
  | "NET_BANKING"
  | "WALLET";

export type ShippingMethod =
  | "STANDARD"
  | "EXPRESS";

export type OrderItem = {
  id: string;
  productId: string | null;
  productName: string;
  productSlug: string;
  currentProductSlug?: string | null;
  sku: string;
  variantId?: string | null;
  variantColour?: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  productImageUrl: string | null;
  productImageAlt: string;
};

export type OrderAddress = {
  recipientName: string;
  phone: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
};

export type OrderCoupon = {
  code: string;
  name: string;
};

export type OrderSummary = {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  shippingMethod: ShippingMethod;
  totalQuantity: number;
  total: number;
  placedAt: string;
  updatedAt: string;
  items: OrderItem[];
};

export type OrderSupportKind = "CANCELLATION" | "RETURN";
export type OrderSupportStatus = "REQUESTED" | "APPROVED" | "REJECTED" | "INSPECTED" | "RESOLVED";

export type OrderReturnLine = {
  orderItemId: string;
  quantity: number;
  acceptedQuantity: number | null;
  restockQuantity: number | null;
};

export type OrderSupportRequest = {
  id: string;
  kind: OrderSupportKind;
  status: OrderSupportStatus;
  reason: string;
  createdAt: string;
  updatedAt: string;
  lines: OrderReturnLine[];
  refundPending: boolean;
};

export type Shipment = { carrier: string; trackingReference: string };

export type CreateOrderSupportRequest = { reason: string; updatedAt: string } & (
  | { kind: "CANCELLATION" }
  | { kind: "RETURN"; items: Pick<OrderReturnLine, "orderItemId" | "quantity">[] }
);

export type OrderDetails =
  OrderSummary & {
    payment?: OrderPayment;
    customerEmail: string;
    customerPhone: string;
    customerName: string;
    deliveryAddress: OrderAddress;

    subtotal: number;
    discountAmount: number;
    shippingCost: number;
    taxAmount: number;
    total: number;

    coupon: OrderCoupon | null;
    notes: string | null;

    confirmedAt: string | null;
    packedAt?: string | null;
    shipment?: Shipment | null;
    availableRequests?: OrderSupportKind[];
    supportRequests?: OrderSupportRequest[];
    shippedAt: string | null;
    deliveredAt: string | null;
    cancelledAt: string | null;
    createdAt: string;
  };

export type OrdersResponse = {
  orders: OrderSummary[];
  totalOrders: number;
};

export type OrderDetailsResponse = {
  order: OrderDetails;
};

export type CreateOrderRequest = {
  cartQuoteToken?: string;
  directPurchase?: DirectQuoteRequest & { quoteToken?: string };

  addressId?: string | null;

  deliveryAddress?: {
    recipientName: string;
    phone: string;
    addressLine1: string;
    addressLine2?: string | null;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };

  shippingMethod:
    | "STANDARD"
    | "EXPRESS";

  paymentMethod: "CASH_ON_DELIVERY" | "ONLINE";

  notes?: string | null;
};

export type DirectQuoteRequest = {
  productId: string;
  variantId?: string | undefined;
  quantity: number;
  couponCode?: string;
};

export type DirectCheckoutQuote = {
  quantity: number;
  stockQuantity: number;
  subtotal: number;
  discountAmount: number;
  coupon: { code: string; isValid: boolean; message: string } | null;
  shipping: Record<CreateOrderRequest["shippingMethod"], { cost: number; total: number }>;
  quoteToken: string;
};

export type OrderTimelineStep = {
  status: OrderStatus;
  title: string;
  description: string;
  completedAt?: string;
  isCompleted: boolean;
};

export type OrderRefund = {
  id: string;
  amountMinor: number;
  method: "COD" | "GATEWAY";
  status: "REQUESTED" | "PENDING" | "SUCCEEDED" | "REJECTED";
  createdAt: string;
};

export type OrderPayment = {
  status?: "RESERVED" | "EXPIRED" | "CAPTURED" | "LATE_CAPTURE" | "REVIEW";
  expiresAt?: string;
  provider?: string;
  refunds: OrderRefund[];
};
