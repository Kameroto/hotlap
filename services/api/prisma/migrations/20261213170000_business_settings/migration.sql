BEGIN;

CREATE TABLE "business_settings" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "brandName" VARCHAR(100) NOT NULL,
    "legalName" VARCHAR(160),
    "description" VARCHAR(1200),
    "publicAddress" VARCHAR(500),
    "gstin" VARCHAR(15),
    "businessPhone" VARCHAR(16),
    "supportPhone" VARCHAR(16),
    "whatsappPhone" VARCHAR(16),
    "generalEmail" VARCHAR(254),
    "supportEmail" VARCHAR(254),
    "instagramUrl" VARCHAR(300),
    "facebookUrl" VARCHAR(300),
    "youtubeUrl" VARCHAR(300),
    "xUrl" VARCHAR(300),
    "operatingHours" VARCHAR(300),
    "timezone" VARCHAR(80),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "business_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "business_settings_singleton" CHECK ("id" = 1),
    CONSTRAINT "business_settings_positive_revision" CHECK ("revision" > 0)
);

INSERT INTO "business_settings" ("brandName", "description")
VALUES ('HotLap', 'HotLap is a specialist Indian store for RC cars, parts, merchandise, and 3D-printed RC accessories.');

COMMIT;
