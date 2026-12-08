-- CreateEnum
CREATE TYPE "AggregatorPlatform" AS ENUM ('ZOMATO', 'SWIGGY');

-- CreateEnum
CREATE TYPE "AggregatorOrderStatus" AS ENUM ('NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP', 'DELIVERED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AggregatorSyncDirection" AS ENUM ('INBOUND', 'OUTBOUND');

-- CreateEnum
CREATE TYPE "AggregatorSyncStatus" AS ENUM ('SUCCESS', 'SIMULATED', 'FAILED');

-- CreateTable
CREATE TABLE "aggregator_configs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "platform" "AggregatorPlatform" NOT NULL,
    "external_outlet_id" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT false,
    "auto_accept_orders" BOOLEAN NOT NULL DEFAULT false,
    "commission_rate_bps" INTEGER NOT NULL DEFAULT 2200,
    "commission_gst_rate_bps" INTEGER NOT NULL DEFAULT 1800,
    "tds_rate_bps" INTEGER NOT NULL DEFAULT 10,
    "default_prep_time_minutes" INTEGER NOT NULL DEFAULT 20,
    "accept_sla_seconds" INTEGER NOT NULL DEFAULT 240,
    "api_base_url" TEXT,
    "api_key_envelope" JSONB,
    "webhook_secret_envelope" JSONB NOT NULL,
    "last_synced_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "aggregator_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "aggregator_menu_mappings" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "platform" "AggregatorPlatform" NOT NULL,
    "menu_item_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "external_item_id" TEXT NOT NULL,
    "external_item_name" TEXT NOT NULL,
    "external_price_paise" INTEGER NOT NULL,
    "is_stock_synced" BOOLEAN NOT NULL DEFAULT true,
    "last_synced_available" BOOLEAN NOT NULL DEFAULT true,
    "last_synced_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "aggregator_menu_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "aggregator_orders" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "platform" "AggregatorPlatform" NOT NULL,
    "external_order_id" TEXT NOT NULL,
    "display_code" TEXT NOT NULL,
    "status" "AggregatorOrderStatus" NOT NULL DEFAULT 'NEW',
    "order_id" TEXT,
    "invoice_id" TEXT,
    "customer_name" TEXT,
    "customer_phone_encrypted" JSONB,
    "delivery_address" TEXT,
    "rider_name" TEXT,
    "rider_phone_encrypted" JSONB,
    "gross_amount_paise" INTEGER NOT NULL,
    "restaurant_discount_paise" INTEGER NOT NULL DEFAULT 0,
    "platform_discount_paise" INTEGER NOT NULL DEFAULT 0,
    "commission_paise" INTEGER NOT NULL DEFAULT 0,
    "commission_gst_paise" INTEGER NOT NULL DEFAULT 0,
    "tds_paise" INTEGER NOT NULL DEFAULT 0,
    "net_payout_paise" INTEGER NOT NULL DEFAULT 0,
    "prep_time_minutes" INTEGER NOT NULL DEFAULT 20,
    "accept_sla_deadline_at" TIMESTAMP(3) NOT NULL,
    "accepted_at" TIMESTAMP(3),
    "ready_at" TIMESTAMP(3),
    "picked_up_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "rejected_reason" TEXT,
    "cancelled_reason" TEXT,
    "sync_error" TEXT,
    "notes" TEXT,
    "items_json" JSONB NOT NULL,
    "raw_payload_json" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "aggregator_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "aggregator_webhook_events" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "platform" "AggregatorPlatform" NOT NULL,
    "external_event_id" TEXT NOT NULL,
    "external_order_id" TEXT,
    "event_type" TEXT NOT NULL,
    "signature_valid" BOOLEAN NOT NULL,
    "processed_status" TEXT NOT NULL,
    "error_message" TEXT,
    "payload_hash_sha256" TEXT NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aggregator_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "aggregator_sync_logs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "platform" "AggregatorPlatform" NOT NULL,
    "direction" "AggregatorSyncDirection" NOT NULL,
    "action" TEXT NOT NULL,
    "status" "AggregatorSyncStatus" NOT NULL,
    "http_status" INTEGER,
    "aggregator_order_id" TEXT,
    "menu_item_id" TEXT,
    "request_summary_json" JSONB NOT NULL,
    "response_summary_json" JSONB,
    "error_message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aggregator_sync_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "aggregator_configs_organization_id_branch_id_idx" ON "aggregator_configs"("organization_id", "branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "aggregator_configs_branch_id_platform_key" ON "aggregator_configs"("branch_id", "platform");

-- CreateIndex
CREATE UNIQUE INDEX "aggregator_configs_platform_external_outlet_id_key" ON "aggregator_configs"("platform", "external_outlet_id");

-- CreateIndex
CREATE INDEX "aggregator_menu_mappings_organization_id_branch_id_menu_ite_idx" ON "aggregator_menu_mappings"("organization_id", "branch_id", "menu_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "aggregator_menu_mappings_branch_id_platform_external_item_i_key" ON "aggregator_menu_mappings"("branch_id", "platform", "external_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "aggregator_orders_order_id_key" ON "aggregator_orders"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "aggregator_orders_invoice_id_key" ON "aggregator_orders"("invoice_id");

-- CreateIndex
CREATE INDEX "aggregator_orders_organization_id_branch_id_platform_status_idx" ON "aggregator_orders"("organization_id", "branch_id", "platform", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "aggregator_orders_branch_id_platform_external_order_id_key" ON "aggregator_orders"("branch_id", "platform", "external_order_id");

-- CreateIndex
CREATE INDEX "aggregator_webhook_events_organization_id_branch_id_receive_idx" ON "aggregator_webhook_events"("organization_id", "branch_id", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "aggregator_webhook_events_branch_id_platform_external_event_key" ON "aggregator_webhook_events"("branch_id", "platform", "external_event_id");

-- CreateIndex
CREATE INDEX "aggregator_sync_logs_organization_id_branch_id_platform_cre_idx" ON "aggregator_sync_logs"("organization_id", "branch_id", "platform", "created_at");

-- AddForeignKey
ALTER TABLE "aggregator_configs" ADD CONSTRAINT "aggregator_configs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_configs" ADD CONSTRAINT "aggregator_configs_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_menu_mappings" ADD CONSTRAINT "aggregator_menu_mappings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_menu_mappings" ADD CONSTRAINT "aggregator_menu_mappings_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_menu_mappings" ADD CONSTRAINT "aggregator_menu_mappings_menu_item_id_fkey" FOREIGN KEY ("menu_item_id") REFERENCES "menu_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_menu_mappings" ADD CONSTRAINT "aggregator_menu_mappings_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "menu_item_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_orders" ADD CONSTRAINT "aggregator_orders_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_orders" ADD CONSTRAINT "aggregator_orders_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_orders" ADD CONSTRAINT "aggregator_orders_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_orders" ADD CONSTRAINT "aggregator_orders_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_webhook_events" ADD CONSTRAINT "aggregator_webhook_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_webhook_events" ADD CONSTRAINT "aggregator_webhook_events_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_sync_logs" ADD CONSTRAINT "aggregator_sync_logs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_sync_logs" ADD CONSTRAINT "aggregator_sync_logs_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_sync_logs" ADD CONSTRAINT "aggregator_sync_logs_aggregator_order_id_fkey" FOREIGN KEY ("aggregator_order_id") REFERENCES "aggregator_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "aggregator_sync_logs" ADD CONSTRAINT "aggregator_sync_logs_menu_item_id_fkey" FOREIGN KEY ("menu_item_id") REFERENCES "menu_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

