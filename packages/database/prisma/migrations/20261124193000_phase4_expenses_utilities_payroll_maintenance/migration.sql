-- CreateEnum
CREATE TYPE "ExpenseCategory" AS ENUM ('RENT', 'CLEANING_HYGIENE', 'MARKETING', 'PACKAGING_SUPPLIES', 'TRANSPORT_LOGISTICS', 'KITCHEN_MISC', 'REPAIR_MAINTENANCE', 'LICENSES_COMPLIANCE', 'OTHER');

-- CreateEnum
CREATE TYPE "ExpenseStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'PAID');

-- CreateEnum
CREATE TYPE "UtilityType" AS ENUM ('ELECTRICITY', 'LPG_GAS', 'PNG_GAS', 'WATER', 'INTERNET', 'GENERATOR_FUEL');

-- CreateEnum
CREATE TYPE "UtilityBillStatus" AS ENUM ('PENDING', 'PAID', 'OVERDUE');

-- CreateEnum
CREATE TYPE "PayrollStatus" AS ENUM ('DRAFT', 'FINALIZED', 'PAID');

-- CreateEnum
CREATE TYPE "EquipmentCategory" AS ENUM ('PRESSURE_FRYER', 'CHARCOAL_GRILL', 'CHILLER_FREEZER', 'EXHAUST_HOOD', 'HVAC_AC', 'POS_HARDWARE', 'GENERATOR', 'WATER_PURIFIER', 'OTHER');

-- CreateEnum
CREATE TYPE "EquipmentStatus" AS ENUM ('OPERATIONAL', 'DEGRADED', 'UNDER_MAINTENANCE', 'OUT_OF_SERVICE');

-- CreateEnum
CREATE TYPE "EquipmentServiceType" AS ENUM ('PREVENTIVE', 'AMC_CHECK', 'REPAIR');

-- CreateEnum
CREATE TYPE "WorkOrderPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "WorkOrderStatus" AS ENUM ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_PARTS', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "operating_expenses" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "expense_number" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "category" "ExpenseCategory" NOT NULL,
    "status" "ExpenseStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "vendor_name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "expense_date" TEXT NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "tax_paise" INTEGER NOT NULL DEFAULT 0,
    "total_paise" INTEGER NOT NULL,
    "payment_method" "PaymentMethod",
    "receipt_ref" TEXT,
    "review_notes" TEXT,
    "created_by_user_id" TEXT NOT NULL,
    "approved_by_user_id" TEXT,
    "approved_at" TIMESTAMP(3),
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "operating_expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "utility_bills" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "utility_type" "UtilityType" NOT NULL,
    "provider_name" TEXT NOT NULL,
    "bill_reference" TEXT NOT NULL,
    "billing_month" TEXT NOT NULL,
    "due_date" TEXT NOT NULL,
    "units_consumed" INTEGER,
    "amount_paise" INTEGER NOT NULL,
    "trailing_avg_paise" INTEGER NOT NULL DEFAULT 0,
    "spike_pct" INTEGER NOT NULL DEFAULT 0,
    "is_spike_alert" BOOLEAN NOT NULL DEFAULT false,
    "status" "UtilityBillStatus" NOT NULL DEFAULT 'PENDING',
    "payment_method" "PaymentMethod",
    "payment_reference" TEXT,
    "paid_at" TIMESTAMP(3),
    "notes" TEXT,
    "recorded_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "utility_bills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_payroll_profiles" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "base_salary_paise" INTEGER NOT NULL,
    "overtime_rate_per_hour_paise" INTEGER NOT NULL DEFAULT 0,
    "default_shift_hours" INTEGER NOT NULL DEFAULT 9,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_payroll_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_runs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "pay_month" TEXT NOT NULL,
    "status" "PayrollStatus" NOT NULL DEFAULT 'DRAFT',
    "total_gross_paise" INTEGER NOT NULL DEFAULT 0,
    "total_net_paise" INTEGER NOT NULL DEFAULT 0,
    "payment_reference" TEXT,
    "notes" TEXT,
    "created_by_user_id" TEXT NOT NULL,
    "finalized_by_user_id" TEXT,
    "finalized_at" TIMESTAMP(3),
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_entries" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "payroll_run_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "days_worked" INTEGER NOT NULL,
    "base_salary_paise" INTEGER NOT NULL,
    "overtime_hours" INTEGER NOT NULL DEFAULT 0,
    "overtime_pay_paise" INTEGER NOT NULL DEFAULT 0,
    "bonus_paise" INTEGER NOT NULL DEFAULT 0,
    "advances_deducted_paise" INTEGER NOT NULL DEFAULT 0,
    "other_deductions_paise" INTEGER NOT NULL DEFAULT 0,
    "gross_pay_paise" INTEGER NOT NULL,
    "net_payable_paise" INTEGER NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_assets" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "asset_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "EquipmentCategory" NOT NULL,
    "status" "EquipmentStatus" NOT NULL DEFAULT 'OPERATIONAL',
    "serial_number" TEXT,
    "vendor_name" TEXT,
    "purchase_date" TEXT,
    "warranty_expiry_date" TEXT,
    "amc_contract_ref" TEXT,
    "service_interval_days" INTEGER NOT NULL DEFAULT 90,
    "last_serviced_at" TEXT,
    "next_service_due_at" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "equipment_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_service_logs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "equipment_asset_id" TEXT NOT NULL,
    "service_type" "EquipmentServiceType" NOT NULL,
    "serviced_date" TEXT NOT NULL,
    "vendor_or_technician" TEXT NOT NULL,
    "cost_paise" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT NOT NULL,
    "next_service_due_at" TEXT,
    "recorded_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "equipment_service_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_orders" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "work_order_number" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "equipment_asset_id" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "priority" "WorkOrderPriority" NOT NULL,
    "status" "WorkOrderStatus" NOT NULL DEFAULT 'OPEN',
    "assigned_to_user_id" TEXT,
    "external_vendor_name" TEXT,
    "sla_due_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),
    "parts_cost_paise" INTEGER NOT NULL DEFAULT 0,
    "labor_cost_paise" INTEGER NOT NULL DEFAULT 0,
    "total_cost_paise" INTEGER NOT NULL DEFAULT 0,
    "resolution_notes" TEXT,
    "proof_ref" TEXT,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "operating_expenses_organization_id_branch_id_expense_date_idx" ON "operating_expenses"("organization_id", "branch_id", "expense_date");

-- CreateIndex
CREATE UNIQUE INDEX "operating_expenses_branch_id_expense_number_key" ON "operating_expenses"("branch_id", "expense_number");

-- CreateIndex
CREATE INDEX "utility_bills_organization_id_branch_id_billing_month_idx" ON "utility_bills"("organization_id", "branch_id", "billing_month");

-- CreateIndex
CREATE UNIQUE INDEX "utility_bills_branch_id_utility_type_bill_reference_key" ON "utility_bills"("branch_id", "utility_type", "bill_reference");

-- CreateIndex
CREATE INDEX "staff_payroll_profiles_organization_id_branch_id_idx" ON "staff_payroll_profiles"("organization_id", "branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_payroll_profiles_branch_id_user_id_key" ON "staff_payroll_profiles"("branch_id", "user_id");

-- CreateIndex
CREATE INDEX "payroll_runs_organization_id_branch_id_pay_month_idx" ON "payroll_runs"("organization_id", "branch_id", "pay_month");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_branch_id_pay_month_key" ON "payroll_runs"("branch_id", "pay_month");

-- CreateIndex
CREATE INDEX "payroll_entries_organization_id_branch_id_payroll_run_id_idx" ON "payroll_entries"("organization_id", "branch_id", "payroll_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_entries_payroll_run_id_user_id_key" ON "payroll_entries"("payroll_run_id", "user_id");

-- CreateIndex
CREATE INDEX "equipment_assets_organization_id_branch_id_category_idx" ON "equipment_assets"("organization_id", "branch_id", "category");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_assets_branch_id_asset_code_key" ON "equipment_assets"("branch_id", "asset_code");

-- CreateIndex
CREATE INDEX "equipment_service_logs_organization_id_branch_id_equipment__idx" ON "equipment_service_logs"("organization_id", "branch_id", "equipment_asset_id");

-- CreateIndex
CREATE INDEX "work_orders_organization_id_branch_id_status_priority_idx" ON "work_orders"("organization_id", "branch_id", "status", "priority");

-- CreateIndex
CREATE UNIQUE INDEX "work_orders_branch_id_work_order_number_key" ON "work_orders"("branch_id", "work_order_number");

-- AddForeignKey
ALTER TABLE "operating_expenses" ADD CONSTRAINT "operating_expenses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operating_expenses" ADD CONSTRAINT "operating_expenses_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operating_expenses" ADD CONSTRAINT "operating_expenses_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operating_expenses" ADD CONSTRAINT "operating_expenses_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "utility_bills" ADD CONSTRAINT "utility_bills_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "utility_bills" ADD CONSTRAINT "utility_bills_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "utility_bills" ADD CONSTRAINT "utility_bills_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_payroll_profiles" ADD CONSTRAINT "staff_payroll_profiles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_payroll_profiles" ADD CONSTRAINT "staff_payroll_profiles_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_payroll_profiles" ADD CONSTRAINT "staff_payroll_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_finalized_by_user_id_fkey" FOREIGN KEY ("finalized_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_payroll_run_id_fkey" FOREIGN KEY ("payroll_run_id") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_assets" ADD CONSTRAINT "equipment_assets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_assets" ADD CONSTRAINT "equipment_assets_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_service_logs" ADD CONSTRAINT "equipment_service_logs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_service_logs" ADD CONSTRAINT "equipment_service_logs_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_service_logs" ADD CONSTRAINT "equipment_service_logs_equipment_asset_id_fkey" FOREIGN KEY ("equipment_asset_id") REFERENCES "equipment_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_service_logs" ADD CONSTRAINT "equipment_service_logs_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_equipment_asset_id_fkey" FOREIGN KEY ("equipment_asset_id") REFERENCES "equipment_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_assigned_to_user_id_fkey" FOREIGN KEY ("assigned_to_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

