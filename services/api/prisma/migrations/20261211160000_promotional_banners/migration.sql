BEGIN;

CREATE TYPE "PromotionalBannerStatus" AS ENUM ('INACTIVE', 'ACTIVE', 'ARCHIVED');

CREATE TABLE promotional_banners (
    id TEXT PRIMARY KEY,
    "productId" TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "imageUrl" TEXT NOT NULL,
    heading TEXT NOT NULL CHECK (char_length(heading) BETWEEN 1 AND 80),
    description TEXT NOT NULL CHECK (char_length(description) <= 160),
    "ctaLabel" TEXT NOT NULL CHECK (char_length("ctaLabel") BETWEEN 1 AND 30),
    priority INTEGER NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 9999),
    status "PromotionalBannerStatus" NOT NULL DEFAULT 'INACTIVE',
    "startsAt" TIMESTAMPTZ(3),
    "endsAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT promotional_banner_window CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "startsAt" < "endsAt")
);

CREATE INDEX "promotional_banners_productId_idx" ON promotional_banners ("productId");
CREATE INDEX promotional_banners_status_priority_id_idx ON promotional_banners (status, priority, id);

COMMIT;
