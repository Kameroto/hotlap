-- Run as the migration/database owner after migrations, with psql ON_ERROR_STOP.
-- Supply distinct non-owner roles with no other memberships or prior column grants.
BEGIN;

REVOKE CREATE, TEMPORARY ON DATABASE :"DBNAME" FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM :"runtime_role", :"audit_export_role";
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM :"runtime_role", :"audit_export_role";
REVOKE ALL ON FUNCTION public.set_bootstrap_admin(UUID, BOOLEAN, UUID)
    FROM PUBLIC, :"runtime_role", :"audit_export_role";
REVOKE ALL ON FUNCTION public.issue_operator_mfa_grant(UUID, public."OperatorMfaPurpose", UUID)
    FROM PUBLIC, :"runtime_role", :"audit_export_role";
GRANT CONNECT ON DATABASE :"DBNAME" TO :"runtime_role", :"audit_export_role";
GRANT USAGE ON SCHEMA public TO :"runtime_role", :"audit_export_role";

GRANT SELECT ON TABLE public.categories, public.products, public.product_images, public.events,
    public.coupons, public.users, public.sessions, public.addresses, public.wishlist_items,
    public.carts, public.cart_items, public.orders, public.order_items, public.order_requests,
    public.password_resets, public.auth_rate_limits, public.operator_credentials,
    public.operator_challenges, public.operator_mfa_grants, public.inventory_adjustments, public.shipments,
    public.order_support_requests, public.order_return_lines TO :"runtime_role";

GRANT INSERT ON TABLE public.users, public.sessions, public.addresses, public.wishlist_items,
    public.carts, public.cart_items, public.orders, public.order_items, public.order_requests,
    public.password_resets, public.auth_rate_limits, public.admin_audit,
    public.operator_credentials, public.operator_challenges TO :"runtime_role";

GRANT INSERT (id, "categoryId", name, slug, sku, brand, "shortDescription", description, price,
    "compareAtPrice", "lowStockThreshold", "isFeatured", specifications, "updatedAt")
    ON TABLE public.products TO :"runtime_role";
GRANT UPDATE ("categoryId", name, slug, sku, brand, "shortDescription", description, price,
    "compareAtPrice", "stockQuantity", "lowStockThreshold", status, "isFeatured", specifications,
    "updatedAt", "hasVariants") ON TABLE public.products TO :"runtime_role";
GRANT INSERT (id, name, slug, description, "isActive", "sortOrder", "createdAt", "updatedAt"),
    UPDATE (name, slug, description, "isActive", "sortOrder", "updatedAt") ON TABLE public.categories TO :"runtime_role";
GRANT INSERT (id, "productId", url, alt, "sortOrder", "isPrimary", "createdAt", "updatedAt"),
    DELETE ON TABLE public.product_images TO :"runtime_role";
GRANT INSERT ON TABLE public.inventory_adjustments TO :"runtime_role";
GRANT UPDATE ("usageCount", "updatedAt") ON TABLE public.coupons TO :"runtime_role";
GRANT UPDATE ("firstName", "lastName", phone, "passwordHash", "emailVerifiedAt", "isActive",
    "registrationPending", "recoveryWatermark", role, "updatedAt") ON TABLE public.users TO :"runtime_role";
GRANT UPDATE ("tokenHash", "expiresAt", "revokedAt", "userAgent", "ipAddress", "updatedAt", "operatorMfaAt")
    ON TABLE public.sessions TO :"runtime_role";
GRANT UPDATE ("orderId") ON TABLE public.order_requests TO :"runtime_role";
GRANT UPDATE (status, "paymentStatus", "confirmedAt", "packedAt", "shippedAt", "deliveredAt", "cancelledAt",
    "codCollectionReference", "cancellationNote", "updatedAt") ON TABLE public.orders TO :"runtime_role";
GRANT INSERT ("orderId", carrier, "trackingReference", "createdAt", "updatedAt"),
    UPDATE (carrier, "trackingReference", "updatedAt") ON TABLE public.shipments TO :"runtime_role";
GRANT INSERT (id, "orderId", "requesterId", kind, reason, "createdAt", "updatedAt"),
    UPDATE (status, "decisionNote", "inspectionNote", "resolutionNote", "updatedAt")
    ON TABLE public.order_support_requests TO :"runtime_role";
GRANT INSERT ("requestId", "orderItemId", quantity), UPDATE ("acceptedQuantity", "restockQuantity")
    ON TABLE public.order_return_lines TO :"runtime_role";
GRANT INSERT ON TABLE public.order_stock_restorations TO :"runtime_role";

GRANT UPDATE ON TABLE public.addresses, public.wishlist_items, public.carts, public.cart_items,
    public.password_resets, public.auth_rate_limits TO :"runtime_role";
GRANT DELETE ON TABLE public.addresses, public.wishlist_items, public.carts, public.cart_items,
    public.password_resets TO :"runtime_role";

GRANT UPDATE (counter) ON TABLE public.operator_credentials TO :"runtime_role";
GRANT DELETE ON TABLE public.operator_credentials, public.operator_challenges,
    public.operator_mfa_grants TO :"runtime_role";

GRANT SELECT ON TABLE public.admin_audit, public.inventory_adjustments, public.order_stock_restorations TO :"audit_export_role";

GRANT SELECT, INSERT ON TABLE public.payment_intents, public.payment_attempts, public.payment_events,
    public.payment_refunds TO :"runtime_role";
GRANT UPDATE ("providerOrderId", "checkoutRequestedAt", status, "captureId", "reviewReason", "nextCheckAt")
    ON TABLE public.payment_intents TO :"runtime_role";
GRANT UPDATE ("processedAt", "nextCheckAt") ON TABLE public.payment_events TO :"runtime_role";
GRANT UPDATE (status, "providerRefundId", "nextCheckAt") ON TABLE public.payment_refunds TO :"runtime_role";
GRANT SELECT ON TABLE public.payment_intents, public.payment_attempts, public.payment_events TO :"audit_export_role";
GRANT SELECT (id, "orderId", method, "amountMinor", status, "providerRefundId", "createdAt")
    ON TABLE public.payment_refunds TO :"audit_export_role";

GRANT INSERT (id, kind, "dedupKey", "orderId", "encryptedPayload", "expiresAt") ON public.background_jobs TO :"runtime_role";
GRANT SELECT ON public.failed_background_jobs TO :"runtime_role";
GRANT EXECUTE ON FUNCTION public.retry_background_job(uuid) TO :"runtime_role";

GRANT SELECT, INSERT ON public.product_variants TO :"runtime_role";
GRANT UPDATE (sku, "colourName", "colourHex", "priceOverride", images, "stockQuantity", "isActive", "updatedAt")
    ON public.product_variants TO :"runtime_role";

GRANT SELECT ON public.promotional_banners TO :"runtime_role";
GRANT INSERT (id, "productId", "imageUrl", heading, description, "ctaLabel", priority, status,
    "startsAt", "endsAt", "createdAt", "updatedAt"),
    UPDATE ("productId", "imageUrl", heading, description, "ctaLabel", priority, status,
    "startsAt", "endsAt", "updatedAt") ON public.promotional_banners TO :"runtime_role";

GRANT SELECT (id, "brandName", "legalName", description, "publicAddress", gstin, "businessPhone",
    "supportPhone", "whatsappPhone", "generalEmail", "supportEmail", "instagramUrl", "facebookUrl",
    "youtubeUrl", "xUrl", "operatingHours", "weeklySchedule", timezone, revision, "updatedAt"),
    UPDATE ("brandName", "legalName", description, "publicAddress", gstin, "businessPhone",
    "supportPhone", "whatsappPhone", "generalEmail", "supportEmail", "instagramUrl", "facebookUrl",
    "youtubeUrl", "xUrl", "operatingHours", "weeklySchedule", timezone, revision, "updatedAt")
    ON TABLE public.business_settings TO :"runtime_role";

COMMIT;
