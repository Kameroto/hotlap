export type GatewayOrder = {
  id: string;
  reference: string;
  amountMinor: number;
  currency: string;
  status: string;
  expiresAt: Date;
  sessionId?: string;
};

export type GatewayAttempt = {
  id: string;
  orderId: string;
  amountMinor: number;
  currency: string;
  status: string;
  captured: boolean;
  completedAt: Date | null;
};

export type GatewayRefund = {
  id: string | null;
  orderId: string;
  paymentId: string;
  reference: string;
  amountMinor: number;
  currency: string;
  status: "PENDING" | "SUCCEEDED" | "REJECTED";
};

export type GatewayEvent = {
  orderId: string;
  kind: string;
  paymentId?: string;
  refundId?: string;
};

export interface PaymentGateway {
  provider: string;
  mode: "sandbox" | "production";
  createOrder(input: {
    id: string;
    key: string;
    amountMinor: number;
    expiresAt: Date;
    customerId: string;
    phone: string;
  }): Promise<GatewayOrder>;
  getOrder(orderId: string): Promise<GatewayOrder | null>;
  getAttempts(orderId: string): Promise<GatewayAttempt[]>;
  createRefund(orderId: string, refundId: string, key: string, amountMinor: number): Promise<void>;
  getRefunds(orderId: string): Promise<GatewayRefund[]>;
  getRefund(orderId: string, refundId: string): Promise<GatewayRefund | null>;
  authenticateEvent(body: Buffer, headers: Record<string, unknown>): GatewayEvent | null;
}
