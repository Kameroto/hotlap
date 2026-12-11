-- Run after runtime-grants.sql as the migration owner, with ON_ERROR_STOP.
-- Use an independent login with no inherited application or owner roles.
BEGIN;
REVOKE ALL ON SCHEMA public FROM :"worker_role";
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM :"worker_role";
GRANT CONNECT ON DATABASE :"DBNAME" TO :"worker_role";
GRANT USAGE ON SCHEMA public TO :"worker_role";
GRANT EXECUTE ON FUNCTION public.prune_expired_auth() TO :"worker_role";

GRANT SELECT, INSERT ON public.background_jobs TO :"worker_role";
GRANT UPDATE (status, attempts, "availableAt", "leaseId", "leaseUntil", "failedAt", "failureCode", "encryptedPayload")
    ON public.background_jobs TO :"worker_role";
GRANT SELECT (id, email, role, "isActive", "registrationPending", "recoveryWatermark")
    ON public.users TO :"worker_role";
GRANT INSERT (id, email, "firstName", "lastName", phone, "passwordHash", "isActive", "registrationPending", "updatedAt", "createdAt"),
    UPDATE ("recoveryWatermark", "updatedAt") ON public.users TO :"worker_role";
GRANT SELECT, INSERT ON public.password_resets TO :"worker_role";
GRANT UPDATE ("tokenHash", "expiresAt") ON public.password_resets TO :"worker_role";

GRANT SELECT (id, status, "paymentStatus", "couponId", "userId", "customerPhone", "customerEmail", "orderNumber"),
    UPDATE (status, "paymentStatus", "confirmedAt", "cancelledAt", "updatedAt") ON public.orders TO :"worker_role";
GRANT SELECT (id, "orderId", "productId", "variantId", quantity) ON public.order_items TO :"worker_role";
GRANT SELECT (id, "stockQuantity"), UPDATE ("stockQuantity", "updatedAt") ON public.products TO :"worker_role";
GRANT SELECT (id, "usageCount"), UPDATE ("usageCount", "updatedAt") ON public.coupons TO :"worker_role";
GRANT SELECT ON public.payment_intents, public.payment_events, public.payment_attempts TO :"worker_role";
GRANT SELECT (id, "orderId", method, "amountMinor", status, "providerRefundId", "nextCheckAt"),
    INSERT (id, "orderId", "requestKey", method, "amountMinor", status, "providerRefundId", reason)
    ON public.payment_refunds TO :"worker_role";
GRANT INSERT ON public.payment_attempts, public.admin_audit TO :"worker_role";
GRANT UPDATE ("providerOrderId", status, "captureId", "reviewReason", "nextCheckAt") ON public.payment_intents TO :"worker_role";
GRANT UPDATE ("processedAt", "nextCheckAt") ON public.payment_events TO :"worker_role";
GRANT UPDATE (status, "providerRefundId", "nextCheckAt") ON public.payment_refunds TO :"worker_role";
GRANT SELECT (id, "productId", "stockQuantity", "updatedAt"), UPDATE ("stockQuantity", "updatedAt")
    ON public.product_variants TO :"worker_role";
GRANT SELECT ("updatedAt") ON public.products TO :"worker_role";
COMMIT;
