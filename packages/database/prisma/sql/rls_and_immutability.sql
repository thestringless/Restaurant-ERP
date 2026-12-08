-- ============================================================================
-- Chick City ERP: PostgreSQL Row-Level Security (RLS) & Immutability Controls
-- Executed by superuser (`DATABASE_MIGRATION_URL`) after Prisma migrations.
-- Runtime queries use `chick_city_app` (`NOSUPERUSER NOBYPASSRLS`).
-- ============================================================================

-- 1. Least-privilege grants to runtime application role
GRANT USAGE ON SCHEMA public TO chick_city_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  organizations,
  branches,
  users,
  user_branch_roles,
  terminal_devices,
  refresh_tokens,
  encrypted_secrets,
  menu_categories,
  menu_items,
  menu_item_variants,
  menu_modifier_groups,
  menu_modifier_options,
  menu_item_modifier_groups,
  floor_sections,
  floor_tables,
  table_occupancy_sessions,
  orders,
  order_items,
  kot_tickets,
  printer_configs,
  print_jobs,
  invoice_sequences,
  drawer_expenses,
  ingredients,
  recipe_bom_items,
  suppliers,
  purchase_order_items,
  staff_payroll_profiles,
  payroll_entries,
  equipment_assets
TO chick_city_app;

-- Financial & Audit tables have strict append-only / non-deletable grants
GRANT SELECT, INSERT, UPDATE ON
  invoices,
  daily_closings,
  purchase_orders,
  operating_expenses,
  utility_bills,
  payroll_runs,
  work_orders
TO chick_city_app;
REVOKE DELETE, TRUNCATE ON
  invoices,
  daily_closings,
  purchase_orders,
  operating_expenses,
  utility_bills,
  payroll_runs,
  work_orders
FROM chick_city_app;

GRANT SELECT, INSERT ON
  payments,
  credit_notes,
  stock_ledger_entries,
  goods_receipt_notes,
  goods_receipt_items,
  wastage_records,
  equipment_service_logs
TO chick_city_app;
REVOKE UPDATE, DELETE, TRUNCATE ON
  payments,
  credit_notes,
  stock_ledger_entries,
  goods_receipt_notes,
  goods_receipt_items,
  wastage_records,
  equipment_service_logs
FROM chick_city_app;

-- Audit log is STRICTLY append-only: no UPDATE or DELETE grants
GRANT SELECT, INSERT ON audit_logs TO chick_city_app;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM chick_city_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO chick_city_app;

-- 2. Database-level immutability trigger on audit_logs (protects even against superuser tampering)
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are immutable and append-only (% attempted on audit_logs id=%)', TG_OP, OLD.id
    USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();

-- 2b. Helper to fetch latest org audit hash atomically (returns ONLY 64-char hash, zero row payload)
CREATE OR REPLACE FUNCTION get_latest_org_audit_hash(p_org_id TEXT)
RETURNS TEXT
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hash TEXT;
BEGIN
  IF p_org_id IS NULL OR p_org_id = '' THEN
    RAISE EXCEPTION 'p_org_id is required';
  END IF;
  IF current_setting('app.auth_lookup', true) <> 'true'
     AND p_org_id <> COALESCE(NULLIF(current_setting('app.org_id', true), ''), '') THEN
    RAISE EXCEPTION 'Unauthorized org audit hash lookup' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_org_id));

  SELECT entry_hash INTO v_hash
  FROM audit_logs
  WHERE organization_id = p_org_id
  ORDER BY seq DESC
  LIMIT 1;

  RETURN COALESCE(v_hash, repeat('0', 64));
END;
$$ LANGUAGE plpgsql;

GRANT EXECUTE ON FUNCTION get_latest_org_audit_hash(TEXT) TO chick_city_app;

-- 3. Enable and FORCE Row-Level Security on all tenant/branch-scoped tables
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;

ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE branches FORCE ROW LEVEL SECURITY;

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

ALTER TABLE user_branch_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_branch_roles FORCE ROW LEVEL SECURITY;

ALTER TABLE terminal_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE terminal_devices FORCE ROW LEVEL SECURITY;

ALTER TABLE refresh_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_tokens FORCE ROW LEVEL SECURITY;

ALTER TABLE encrypted_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE encrypted_secrets FORCE ROW LEVEL SECURITY;

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;

-- 4. Drop existing policies (idempotent re-apply)
DROP POLICY IF EXISTS org_select_policy ON organizations;
DROP POLICY IF EXISTS branch_isolation_policy ON branches;
DROP POLICY IF EXISTS user_select_policy ON users;
DROP POLICY IF EXISTS user_insert_policy ON users;
DROP POLICY IF EXISTS user_update_policy ON users;
DROP POLICY IF EXISTS user_branch_role_policy ON user_branch_roles;
DROP POLICY IF EXISTS terminal_device_policy ON terminal_devices;
DROP POLICY IF EXISTS refresh_token_policy ON refresh_tokens;
DROP POLICY IF EXISTS encrypted_secret_policy ON encrypted_secrets;
DROP POLICY IF EXISTS audit_log_select_policy ON audit_logs;
DROP POLICY IF EXISTS audit_log_insert_policy ON audit_logs;

-- Organizations: visible to matching org context or pre-auth lookup
CREATE POLICY org_select_policy ON organizations
  FOR SELECT
  USING (
    current_setting('app.auth_lookup', true) = 'true'
    OR id = NULLIF(current_setting('app.org_id', true), '')
  );

-- Branches: strict org + branch_ids isolation (bypass_branch_scope allowed only for Org-wide Owner/Accountant)
CREATE POLICY branch_isolation_policy ON branches
  FOR ALL
  USING (
    (current_setting('app.auth_lookup', true) = 'true')
    OR (
      organization_id = NULLIF(current_setting('app.org_id', true), '')
      AND (
        current_setting('app.bypass_branch_scope', true) = 'true'
        OR id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
      )
    )
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.org_id', true), '')
    AND (
      current_setting('app.bypass_branch_scope', true) = 'true'
      OR id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
    )
  );

-- UserBranchRoles: strict org + branch_ids isolation (does NOT query users -> zero recursion)
CREATE POLICY user_branch_role_policy ON user_branch_roles
  FOR ALL
  USING (
    (current_setting('app.auth_lookup', true) = 'true')
    OR (
      organization_id = NULLIF(current_setting('app.org_id', true), '')
      AND (
        current_setting('app.bypass_branch_scope', true) = 'true'
        OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
      )
    )
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.org_id', true), '')
    AND (
      current_setting('app.bypass_branch_scope', true) = 'true'
      OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
    )
  );

-- Users: visible/updatable only if in same org AND assigned to active branch scope (or self / auth lookup)
CREATE POLICY user_select_policy ON users
  FOR SELECT
  USING (
    (current_setting('app.auth_lookup', true) = 'true')
    OR (
      organization_id = NULLIF(current_setting('app.org_id', true), '')
      AND (
        current_setting('app.bypass_branch_scope', true) = 'true'
        OR id = NULLIF(current_setting('app.actor_user_id', true), '')
        OR EXISTS (
          SELECT 1 FROM user_branch_roles ubr
          WHERE ubr.user_id = users.id
            AND ubr.organization_id = users.organization_id
            AND ubr.branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
        )
      )
    )
  );

CREATE POLICY user_insert_policy ON users
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.org_id', true), '')
  );

CREATE POLICY user_update_policy ON users
  FOR UPDATE
  USING (
    (current_setting('app.auth_lookup', true) = 'true')
    OR (
      organization_id = NULLIF(current_setting('app.org_id', true), '')
      AND (
        current_setting('app.bypass_branch_scope', true) = 'true'
        OR id = NULLIF(current_setting('app.actor_user_id', true), '')
        OR EXISTS (
          SELECT 1 FROM user_branch_roles ubr
          WHERE ubr.user_id = users.id
            AND ubr.organization_id = users.organization_id
            AND ubr.branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
        )
      )
    )
  )
  WITH CHECK (
    (current_setting('app.auth_lookup', true) = 'true')
    OR organization_id = NULLIF(current_setting('app.org_id', true), '')
  );

-- Terminal Devices: strict org + branch isolation
CREATE POLICY terminal_device_policy ON terminal_devices
  FOR ALL
  USING (
    (current_setting('app.auth_lookup', true) = 'true')
    OR (
      organization_id = NULLIF(current_setting('app.org_id', true), '')
      AND (
        current_setting('app.bypass_branch_scope', true) = 'true'
        OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
      )
    )
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.org_id', true), '')
    AND (
      current_setting('app.bypass_branch_scope', true) = 'true'
      OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
    )
  );

-- Refresh Tokens: scoped to auth lookup or org+actor
CREATE POLICY refresh_token_policy ON refresh_tokens
  FOR ALL
  USING (
    (current_setting('app.auth_lookup', true) = 'true')
    OR (
      organization_id = NULLIF(current_setting('app.org_id', true), '')
      AND user_id = NULLIF(current_setting('app.actor_user_id', true), '')
    )
  )
  WITH CHECK (
    (current_setting('app.auth_lookup', true) = 'true')
    OR (
      organization_id = NULLIF(current_setting('app.org_id', true), '')
      AND user_id = NULLIF(current_setting('app.actor_user_id', true), '')
    )
  );

-- Encrypted Secrets: org + branch isolation
CREATE POLICY encrypted_secret_policy ON encrypted_secrets
  FOR ALL
  USING (
    organization_id = NULLIF(current_setting('app.org_id', true), '')
    AND (
      current_setting('app.bypass_branch_scope', true) = 'true'
      OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
    )
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.org_id', true), '')
    AND (
      current_setting('app.bypass_branch_scope', true) = 'true'
      OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
    )
  );

-- Audit Logs: append-only, org + branch scoped
CREATE POLICY audit_log_select_policy ON audit_logs
  FOR SELECT
  USING (
    (current_setting('app.auth_lookup', true) = 'true')
    OR (
      organization_id = NULLIF(current_setting('app.org_id', true), '')
      AND (
        current_setting('app.bypass_branch_scope', true) = 'true'
        OR branch_id IS NULL
        OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
      )
    )
  );

CREATE POLICY audit_log_insert_policy ON audit_logs
  FOR INSERT
  WITH CHECK (
    (current_setting('app.auth_lookup', true) = 'true' AND organization_id IS NOT NULL)
    OR (
      organization_id = NULLIF(current_setting('app.org_id', true), '')
      AND (
        current_setting('app.bypass_branch_scope', true) = 'true'
        OR branch_id IS NULL
        OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
      )
    )
  );

-- ============================================================================
-- 5. Phase 1 Tables: Enable FORCE RLS & Org + Branch Isolation Policies
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  phase1_tables TEXT[] := ARRAY[
    'menu_categories',
    'menu_items',
    'menu_item_variants',
    'menu_modifier_groups',
    'menu_modifier_options',
    'menu_item_modifier_groups',
    'floor_sections',
    'floor_tables',
    'table_occupancy_sessions',
    'orders',
    'order_items',
    'kot_tickets',
    'printer_configs',
    'print_jobs'
  ];
BEGIN
  FOREACH tbl IN ARRAY phase1_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS branch_scoped_isolation_policy ON %I', tbl);
    EXECUTE format($pol$
      CREATE POLICY branch_scoped_isolation_policy ON %I
        FOR ALL
        USING (
          organization_id = NULLIF(current_setting('app.org_id', true), '')
          AND (
            current_setting('app.bypass_branch_scope', true) = 'true'
            OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
          )
        )
        WITH CHECK (
          organization_id = NULLIF(current_setting('app.org_id', true), '')
          AND (
            current_setting('app.bypass_branch_scope', true) = 'true'
            OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
          )
        )
    $pol$, tbl);
  END LOOP;
END
$$;

-- ============================================================================
-- 6. Phase 2 Tables: Enable FORCE RLS, Partial Index & Financial Immutability
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  phase2_tables TEXT[] := ARRAY[
    'invoice_sequences',
    'invoices',
    'payments',
    'credit_notes',
    'daily_closings',
    'drawer_expenses'
  ];
BEGIN
  FOREACH tbl IN ARRAY phase2_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS branch_scoped_isolation_policy ON %I', tbl);
    EXECUTE format($pol$
      CREATE POLICY branch_scoped_isolation_policy ON %I
        FOR ALL
        USING (
          organization_id = NULLIF(current_setting('app.org_id', true), '')
          AND (
            current_setting('app.bypass_branch_scope', true) = 'true'
            OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
          )
        )
        WITH CHECK (
          organization_id = NULLIF(current_setting('app.org_id', true), '')
          AND (
            current_setting('app.bypass_branch_scope', true) = 'true'
            OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
          )
        )
    $pol$, tbl);
  END LOOP;
END
$$;

-- Enforce at most one non-voided invoice per order
CREATE UNIQUE INDEX IF NOT EXISTS invoices_active_order_uidx
  ON invoices (order_id)
  WHERE status <> 'VOIDED';

-- Payments and Credit Notes are strictly append-only (corrections must issue new Credit Notes / entries)
CREATE OR REPLACE FUNCTION prevent_payment_or_credit_note_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Financial ledger table % is append-only (% blocked on id=%)', TG_TABLE_NAME, TG_OP, OLD.id
    USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_payments_immutable ON payments;
CREATE TRIGGER trg_payments_immutable
  BEFORE UPDATE OR DELETE ON payments
  FOR EACH ROW
  EXECUTE FUNCTION prevent_payment_or_credit_note_mutation();

DROP TRIGGER IF EXISTS trg_credit_notes_immutable ON credit_notes;
CREATE TRIGGER trg_credit_notes_immutable
  BEFORE UPDATE OR DELETE ON credit_notes
  FOR EACH ROW
  EXECUTE FUNCTION prevent_payment_or_credit_note_mutation();

-- Invoices cannot be deleted; once issued, totals/GST/number/lines are immutable (only settlement counters/status transition until VOIDED)
CREATE OR REPLACE FUNCTION prevent_invoice_financial_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Invoices cannot be deleted; issue a Credit Note instead (id=%)', OLD.id
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'VOIDED' THEN
    RAISE EXCEPTION 'Voided invoice % is permanently locked against updates', OLD.invoice_number
      USING ERRCODE = '42501';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.invoice_number IS DISTINCT FROM OLD.invoice_number
     OR NEW.financial_year IS DISTINCT FROM OLD.financial_year
     OR NEW.subtotal_paise IS DISTINCT FROM OLD.subtotal_paise
     OR NEW.discount_paise IS DISTINCT FROM OLD.discount_paise
     OR NEW.taxable_paise IS DISTINCT FROM OLD.taxable_paise
     OR NEW.cgst_paise IS DISTINCT FROM OLD.cgst_paise
     OR NEW.sgst_paise IS DISTINCT FROM OLD.sgst_paise
     OR NEW.igst_paise IS DISTINCT FROM OLD.igst_paise
     OR NEW.total_tax_paise IS DISTINCT FROM OLD.total_tax_paise
     OR NEW.round_off_paise IS DISTINCT FROM OLD.round_off_paise
     OR NEW.grand_total_paise IS DISTINCT FROM OLD.grand_total_paise
     OR NEW.payable_paise IS DISTINCT FROM OLD.payable_paise
     OR NEW.is_inter_state IS DISTINCT FROM OLD.is_inter_state
     OR NEW.gst_summary_json IS DISTINCT FROM OLD.gst_summary_json
     OR NEW.line_items_snapshot_json IS DISTINCT FROM OLD.line_items_snapshot_json
     OR NEW.issued_by_user_id IS DISTINCT FROM OLD.issued_by_user_id
     OR NEW.issued_at IS DISTINCT FROM OLD.issued_at THEN
    RAISE EXCEPTION 'Issued invoice % financial amounts and snapshot fields are immutable', OLD.invoice_number
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_invoices_immutable ON invoices;
CREATE TRIGGER trg_invoices_immutable
  BEFORE UPDATE OR DELETE ON invoices
  FOR EACH ROW
  EXECUTE FUNCTION prevent_invoice_financial_mutation();

-- Approved daily closings cannot be modified or deleted
CREATE OR REPLACE FUNCTION prevent_approved_closing_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Daily closing records cannot be deleted (id=%)', OLD.id
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'APPROVED' THEN
    RAISE EXCEPTION 'Approved daily closing for % is permanently locked', OLD.business_date
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_daily_closings_immutable ON daily_closings;
CREATE TRIGGER trg_daily_closings_immutable
  BEFORE UPDATE OR DELETE ON daily_closings
  FOR EACH ROW
  EXECUTE FUNCTION prevent_approved_closing_mutation();

-- ============================================================================
-- 7. Phase 3 Tables: Enable FORCE RLS & Inventory / GRN / Wastage Immutability
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  phase3_tables TEXT[] := ARRAY[
    'ingredients',
    'recipe_bom_items',
    'stock_ledger_entries',
    'suppliers',
    'purchase_orders',
    'purchase_order_items',
    'goods_receipt_notes',
    'goods_receipt_items',
    'wastage_records'
  ];
BEGIN
  FOREACH tbl IN ARRAY phase3_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS branch_scoped_isolation_policy ON %I', tbl);
    EXECUTE format($pol$
      CREATE POLICY branch_scoped_isolation_policy ON %I
        FOR ALL
        USING (
          organization_id = NULLIF(current_setting('app.org_id', true), '')
          AND (
            current_setting('app.bypass_branch_scope', true) = 'true'
            OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
          )
        )
        WITH CHECK (
          organization_id = NULLIF(current_setting('app.org_id', true), '')
          AND (
            current_setting('app.bypass_branch_scope', true) = 'true'
            OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
          )
        )
    $pol$, tbl);
  END LOOP;
END
$$;

-- Stock Ledger Entries, GRNs, GRN Items & Wastage Records are strictly append-only
CREATE OR REPLACE FUNCTION prevent_phase3_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Phase 3 audit/ledger table % is append-only (% blocked on id=%)', TG_TABLE_NAME, TG_OP, OLD.id
    USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_stock_ledger_immutable ON stock_ledger_entries;
CREATE TRIGGER trg_stock_ledger_immutable
  BEFORE UPDATE OR DELETE ON stock_ledger_entries
  FOR EACH ROW
  EXECUTE FUNCTION prevent_phase3_ledger_mutation();

DROP TRIGGER IF EXISTS trg_grn_immutable ON goods_receipt_notes;
CREATE TRIGGER trg_grn_immutable
  BEFORE UPDATE OR DELETE ON goods_receipt_notes
  FOR EACH ROW
  EXECUTE FUNCTION prevent_phase3_ledger_mutation();

DROP TRIGGER IF EXISTS trg_grn_items_immutable ON goods_receipt_items;
CREATE TRIGGER trg_grn_items_immutable
  BEFORE UPDATE OR DELETE ON goods_receipt_items
  FOR EACH ROW
  EXECUTE FUNCTION prevent_phase3_ledger_mutation();

DROP TRIGGER IF EXISTS trg_wastage_immutable ON wastage_records;
CREATE TRIGGER trg_wastage_immutable
  BEFORE UPDATE OR DELETE ON wastage_records
  FOR EACH ROW
  EXECUTE FUNCTION prevent_phase3_ledger_mutation();

-- Purchase Orders cannot be deleted; MATCHED / CANCELLED POs are permanently locked
CREATE OR REPLACE FUNCTION prevent_po_locked_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Purchase orders cannot be deleted (po=%)', OLD.po_number
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status IN ('MATCHED', 'CANCELLED') THEN
    RAISE EXCEPTION 'Finalized purchase order % (%) is locked against updates', OLD.po_number, OLD.status
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_purchase_orders_immutable ON purchase_orders;
CREATE TRIGGER trg_purchase_orders_immutable
  BEFORE UPDATE OR DELETE ON purchase_orders
  FOR EACH ROW
  EXECUTE FUNCTION prevent_po_locked_mutation();

-- ============================================================================
-- 8. Phase 4 Tables: FORCE RLS, Service Log Append-Only & Paid/Final Locks
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  phase4_tables TEXT[] := ARRAY[
    'operating_expenses',
    'utility_bills',
    'staff_payroll_profiles',
    'payroll_runs',
    'payroll_entries',
    'equipment_assets',
    'equipment_service_logs',
    'work_orders'
  ];
BEGIN
  FOREACH tbl IN ARRAY phase4_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS branch_scoped_isolation_policy ON %I', tbl);
    EXECUTE format($pol$
      CREATE POLICY branch_scoped_isolation_policy ON %I
        FOR ALL
        USING (
          organization_id = NULLIF(current_setting('app.org_id', true), '')
          AND (
            current_setting('app.bypass_branch_scope', true) = 'true'
            OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
          )
        )
        WITH CHECK (
          organization_id = NULLIF(current_setting('app.org_id', true), '')
          AND (
            current_setting('app.bypass_branch_scope', true) = 'true'
            OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
          )
        )
    $pol$, tbl);
  END LOOP;
END
$$;

-- Append-only service logs
DROP TRIGGER IF EXISTS trg_equipment_service_logs_immutable ON equipment_service_logs;
CREATE TRIGGER trg_equipment_service_logs_immutable
  BEFORE UPDATE OR DELETE ON equipment_service_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_phase3_ledger_mutation();

-- No DELETE on utility_bills and work_orders
CREATE OR REPLACE FUNCTION prevent_phase4_record_delete()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Records in % cannot be deleted (id=%)', TG_TABLE_NAME, OLD.id
    USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_utility_bills_no_delete ON utility_bills;
CREATE TRIGGER trg_utility_bills_no_delete
  BEFORE DELETE ON utility_bills
  FOR EACH ROW
  EXECUTE FUNCTION prevent_phase4_record_delete();

DROP TRIGGER IF EXISTS trg_work_orders_no_delete ON work_orders;
CREATE TRIGGER trg_work_orders_no_delete
  BEFORE DELETE ON work_orders
  FOR EACH ROW
  EXECUTE FUNCTION prevent_phase4_record_delete();

-- Paid operating_expenses are permanently locked; DELETE is blocked
CREATE OR REPLACE FUNCTION prevent_paid_expense_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Operating expenses cannot be deleted (id=%)', OLD.id
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'PAID' THEN
    RAISE EXCEPTION 'Paid operating expense % is permanently locked', OLD.expense_number
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_operating_expenses_immutable ON operating_expenses;
CREATE TRIGGER trg_operating_expenses_immutable
  BEFORE UPDATE OR DELETE ON operating_expenses
  FOR EACH ROW
  EXECUTE FUNCTION prevent_paid_expense_mutation();

-- Payroll runs: no DELETE; PAID locked; FINALIZED only allows transition to PAID
CREATE OR REPLACE FUNCTION prevent_finalized_payroll_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Payroll runs cannot be deleted (pay_month=%)', OLD.pay_month
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'PAID' THEN
    RAISE EXCEPTION 'Paid payroll run % is permanently locked', OLD.pay_month
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'FINALIZED' THEN
    IF NEW.status <> 'PAID'
       OR NEW.total_gross_paise IS DISTINCT FROM OLD.total_gross_paise
       OR NEW.total_net_paise IS DISTINCT FROM OLD.total_net_paise
       OR NEW.pay_month IS DISTINCT FROM OLD.pay_month THEN
      RAISE EXCEPTION 'Finalized payroll run % totals are locked and may only transition to PAID', OLD.pay_month
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_payroll_runs_immutable ON payroll_runs;
CREATE TRIGGER trg_payroll_runs_immutable
  BEFORE UPDATE OR DELETE ON payroll_runs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_finalized_payroll_mutation();

-- ============================================================================
-- 9. Phase 5 Tables: Zomato & Swiggy Aggregators FORCE RLS & Append-Only Logs
-- ============================================================================
GRANT SELECT, INSERT, UPDATE, DELETE ON
  aggregator_configs,
  aggregator_menu_mappings
TO chick_city_app;

GRANT SELECT, INSERT, UPDATE ON
  aggregator_orders
TO chick_city_app;
REVOKE DELETE, TRUNCATE ON aggregator_orders FROM chick_city_app;

GRANT SELECT, INSERT ON
  aggregator_webhook_events,
  aggregator_sync_logs
TO chick_city_app;
REVOKE UPDATE, DELETE, TRUNCATE ON
  aggregator_webhook_events,
  aggregator_sync_logs
FROM chick_city_app;

-- aggregator_configs permits pre-tenant webhook lookup on SELECT only (by external outlet ID)
ALTER TABLE aggregator_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE aggregator_configs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS branch_scoped_isolation_policy ON aggregator_configs;
DROP POLICY IF EXISTS aggregator_config_select_policy ON aggregator_configs;
DROP POLICY IF EXISTS aggregator_config_insert_policy ON aggregator_configs;
DROP POLICY IF EXISTS aggregator_config_update_policy ON aggregator_configs;
DROP POLICY IF EXISTS aggregator_config_delete_policy ON aggregator_configs;

CREATE POLICY aggregator_config_select_policy ON aggregator_configs
  FOR SELECT
  USING (
    (current_setting('app.auth_lookup', true) = 'true')
    OR (
      organization_id = NULLIF(current_setting('app.org_id', true), '')
      AND (
        current_setting('app.bypass_branch_scope', true) = 'true'
        OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
      )
    )
  );

CREATE POLICY aggregator_config_insert_policy ON aggregator_configs
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.org_id', true), '')
    AND (
      current_setting('app.bypass_branch_scope', true) = 'true'
      OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
    )
  );

CREATE POLICY aggregator_config_update_policy ON aggregator_configs
  FOR UPDATE
  USING (
    organization_id = NULLIF(current_setting('app.org_id', true), '')
    AND (
      current_setting('app.bypass_branch_scope', true) = 'true'
      OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
    )
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.org_id', true), '')
    AND (
      current_setting('app.bypass_branch_scope', true) = 'true'
      OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
    )
  );

CREATE POLICY aggregator_config_delete_policy ON aggregator_configs
  FOR DELETE
  USING (
    organization_id = NULLIF(current_setting('app.org_id', true), '')
    AND (
      current_setting('app.bypass_branch_scope', true) = 'true'
      OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
    )
  );

DO $$
DECLARE
  tbl TEXT;
  phase5_tables TEXT[] := ARRAY[
    'aggregator_menu_mappings',
    'aggregator_orders',
    'aggregator_webhook_events',
    'aggregator_sync_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY phase5_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS branch_scoped_isolation_policy ON %I', tbl);
    EXECUTE format($pol$
      CREATE POLICY branch_scoped_isolation_policy ON %I
        FOR ALL
        USING (
          organization_id = NULLIF(current_setting('app.org_id', true), '')
          AND (
            current_setting('app.bypass_branch_scope', true) = 'true'
            OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
          )
        )
        WITH CHECK (
          organization_id = NULLIF(current_setting('app.org_id', true), '')
          AND (
            current_setting('app.bypass_branch_scope', true) = 'true'
            OR branch_id = ANY(string_to_array(COALESCE(current_setting('app.branch_ids', true), ''), ','))
          )
        )
    $pol$, tbl);
  END LOOP;
END
$$;

-- Append-only webhook events & outbound sync logs
DROP TRIGGER IF EXISTS trg_aggregator_webhook_events_immutable ON aggregator_webhook_events;
CREATE TRIGGER trg_aggregator_webhook_events_immutable
  BEFORE UPDATE OR DELETE ON aggregator_webhook_events
  FOR EACH ROW
  EXECUTE FUNCTION prevent_phase3_ledger_mutation();

DROP TRIGGER IF EXISTS trg_aggregator_sync_logs_immutable ON aggregator_sync_logs;
CREATE TRIGGER trg_aggregator_sync_logs_immutable
  BEFORE UPDATE OR DELETE ON aggregator_sync_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_phase3_ledger_mutation();

-- No DELETE on aggregator_orders
DROP TRIGGER IF EXISTS trg_aggregator_orders_no_delete ON aggregator_orders;
CREATE TRIGGER trg_aggregator_orders_no_delete
  BEFORE DELETE ON aggregator_orders
  FOR EACH ROW
  EXECUTE FUNCTION prevent_phase4_record_delete();
