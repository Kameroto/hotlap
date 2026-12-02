CREATE TABLE "order_requests" (
    "userId" TEXT NOT NULL,
    "key" UUID NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "orderId" TEXT,

    CONSTRAINT "order_requests_pkey" PRIMARY KEY ("userId", "key")
);

CREATE UNIQUE INDEX "order_requests_orderId_key" ON "order_requests"("orderId");

ALTER TABLE "order_requests" ADD CONSTRAINT "order_requests_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "order_requests" ADD CONSTRAINT "order_requests_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
