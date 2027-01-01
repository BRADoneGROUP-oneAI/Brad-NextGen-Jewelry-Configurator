-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "scope" TEXT,
    "expires" TIMESTAMP(3),
    "accessToken" TEXT NOT NULL,
    "userId" BIGINT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "accountOwner" BOOLEAN NOT NULL DEFAULT false,
    "locale" TEXT,
    "collaborator" BOOLEAN DEFAULT false,
    "emailVerified" BOOLEAN DEFAULT false,
    "refreshToken" TEXT,
    "refreshTokenExpires" TIMESTAMP(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shop" (
    "shop" TEXT NOT NULL,
    "shopGid" TEXT,
    "name" TEXT,
    "currency" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "settings" JSONB NOT NULL,
    "rates" JSONB NOT NULL,
    "ratesUpdatedAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3),
    "pausedReason" TEXT,
    "lastRun" JSONB,
    "lockedUntil" TIMESTAMP(3),
    "plan" TEXT,
    "planCheckedAt" TIMESTAMP(3),
    "uninstalledAt" TIMESTAMP(3),
    "pricingSavedAt" TIMESTAMP(3),
    "blockSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shop_pkey" PRIMARY KEY ("shop")
);

-- CreateTable
CREATE TABLE "RateSnapshot" (
    "id" SERIAL NOT NULL,
    "base" TEXT NOT NULL,
    "metals" JSONB NOT NULL,
    "currencies" JSONB NOT NULL,
    "ratesAt" TIMESTAMP(3) NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RateSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ring" (
    "shop" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "image" TEXT,
    "image2" TEXT,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "sellable" BOOLEAN NOT NULL DEFAULT false,
    "ready" BOOLEAN NOT NULL DEFAULT false,
    "problem" TEXT,
    "shapes" TEXT[],
    "minCarat" DOUBLE PRECISION,
    "maxCarat" DOUBLE PRECISION,
    "priceMode" TEXT NOT NULL DEFAULT 'formula',
    "baseSize" DOUBLE PRECISION,
    "gramsPerSize" DOUBLE PRECISION,
    "minPrice" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "maxPrice" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Ring_pkey" PRIMARY KEY ("shop","productId")
);

-- CreateTable
CREATE TABLE "RingVariant" (
    "shop" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "options" JSONB NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "price" DOUBLE PRECISION NOT NULL,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "metal" TEXT,
    "weight" DOUBLE PRECISION,
    "making" DOUBLE PRECISION,
    "sideStones" DOUBLE PRECISION,
    "breakdown" JSONB,

    CONSTRAINT "RingVariant_pkey" PRIMARY KEY ("shop","variantId")
);

-- CreateTable
CREATE TABLE "Diamond" (
    "id" SERIAL NOT NULL,
    "shop" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "shape" TEXT NOT NULL,
    "carat" DOUBLE PRECISION NOT NULL,
    "color" TEXT NOT NULL,
    "clarity" TEXT NOT NULL,
    "cut" TEXT NOT NULL DEFAULT '',
    "lab" TEXT NOT NULL DEFAULT '',
    "certificate" TEXT NOT NULL DEFAULT '',
    "certificateUrl" TEXT NOT NULL DEFAULT '',
    "image" TEXT NOT NULL DEFAULT '',
    "cost" DOUBLE PRECISION NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "quantity" INTEGER,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "soldAt" TIMESTAMP(3),
    "productId" TEXT,
    "variantId" TEXT,
    "outOfDate" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Diamond_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Session_shop_idx" ON "Session"("shop");

-- CreateIndex
CREATE INDEX "Shop_nextRunAt_idx" ON "Shop"("nextRunAt");

-- CreateIndex
CREATE INDEX "RateSnapshot_fetchedAt_idx" ON "RateSnapshot"("fetchedAt");

-- CreateIndex
CREATE INDEX "Ring_shop_ready_visible_sellable_idx" ON "Ring"("shop", "ready", "visible", "sellable");

-- CreateIndex
CREATE INDEX "Ring_shop_handle_idx" ON "Ring"("shop", "handle");

-- CreateIndex
CREATE INDEX "RingVariant_shop_productId_idx" ON "RingVariant"("shop", "productId");

-- CreateIndex
CREATE INDEX "Diamond_shop_visible_shape_carat_idx" ON "Diamond"("shop", "visible", "shape", "carat");

-- CreateIndex
CREATE INDEX "Diamond_shop_visible_price_idx" ON "Diamond"("shop", "visible", "price");

-- CreateIndex
CREATE INDEX "Diamond_shop_productId_idx" ON "Diamond"("shop", "productId");

-- CreateIndex
CREATE INDEX "Diamond_shop_outOfDate_idx" ON "Diamond"("shop", "outOfDate");

-- CreateIndex
CREATE UNIQUE INDEX "Diamond_shop_sku_key" ON "Diamond"("shop", "sku");

-- AddForeignKey
ALTER TABLE "RingVariant" ADD CONSTRAINT "RingVariant_shop_productId_fkey" FOREIGN KEY ("shop", "productId") REFERENCES "Ring"("shop", "productId") ON DELETE CASCADE ON UPDATE CASCADE;

