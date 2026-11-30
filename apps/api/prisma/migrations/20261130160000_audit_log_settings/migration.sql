
-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "seq" BIGSERIAL NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "event" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "actor_id" UUID,
    "actor_username" TEXT,
    "actor_name" TEXT,
    "actor_role" TEXT,
    "session_id" UUID,
    "entity_type" TEXT,
    "entity_id" TEXT,
    "entity_label" TEXT,
    "summary" TEXT NOT NULL,
    "changes" JSONB NOT NULL DEFAULT '[]',
    "details" JSONB NOT NULL DEFAULT '{}',
    "project_id" UUID,
    "ip_address" TEXT,
    "user_agent" TEXT,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_profile" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "legal_name" TEXT NOT NULL,
    "trade_name" TEXT,
    "address_line1" TEXT NOT NULL,
    "address_line2" TEXT,
    "city" TEXT NOT NULL,
    "state_code" TEXT NOT NULL,
    "pin_code" TEXT NOT NULL,
    "gstin" TEXT,
    "pan" TEXT,
    "tan" TEXT,
    "cin" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "website" TEXT,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "company_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branding" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "company_name" TEXT NOT NULL,
    "product_name" TEXT NOT NULL,
    "logo" BYTEA,
    "logo_type" TEXT,
    "logo_updated_at" TIMESTAMPTZ(3),
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "branding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "web_idle_minutes" INTEGER,
    "web_absolute_hours" INTEGER,
    "mobile_idle_hours" INTEGER,
    "mobile_absolute_days" INTEGER,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "security_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "number_series" (
    "key" TEXT NOT NULL,
    "pattern" TEXT NOT NULL,
    "reset" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "start_at" INTEGER NOT NULL DEFAULT 1,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "number_series_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "number_counters" (
    "series_key" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "last_value" BIGINT NOT NULL,

    CONSTRAINT "number_counters_pkey" PRIMARY KEY ("series_key","period","scope_key")
);

-- CreateTable
CREATE TABLE "issued_numbers" (
    "series_key" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "issued_numbers_pkey" PRIMARY KEY ("series_key","number")
);

-- CreateTable
CREATE TABLE "approval_policy_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "subject" TEXT NOT NULL,
    "effective_from" DATE NOT NULL,
    "mode" TEXT NOT NULL,
    "self_approval" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT NOT NULL DEFAULT '',
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "approval_policy_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_levels" (
    "version_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "role_key" TEXT NOT NULL,
    "up_to_paise" BIGINT,

    CONSTRAINT "approval_levels_pkey" PRIMARY KEY ("version_id","position")
);

-- CreateIndex
CREATE UNIQUE INDEX "audit_events_seq_key" ON "audit_events"("seq");

-- CreateIndex
CREATE INDEX "audit_events_occurred_at_idx" ON "audit_events"("occurred_at");

-- CreateIndex
CREATE INDEX "audit_events_entity_type_entity_id_idx" ON "audit_events"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_events_actor_id_occurred_at_idx" ON "audit_events"("actor_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "audit_events_area_occurred_at_idx" ON "audit_events"("area", "occurred_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "approval_policy_versions_subject_effective_from_key" ON "approval_policy_versions"("subject", "effective_from");

-- CreateIndex
CREATE INDEX "approval_levels_role_key_idx" ON "approval_levels"("role_key");

-- AddForeignKey
ALTER TABLE "number_counters" ADD CONSTRAINT "number_counters_series_key_fkey" FOREIGN KEY ("series_key") REFERENCES "number_series"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "issued_numbers" ADD CONSTRAINT "issued_numbers_series_key_fkey" FOREIGN KEY ("series_key") REFERENCES "number_series"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_levels" ADD CONSTRAINT "approval_levels_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "approval_policy_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_levels" ADD CONSTRAINT "approval_levels_role_key_fkey" FOREIGN KEY ("role_key") REFERENCES "roles"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Checks the application also makes, kept in the database as a last line of defence.
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_action_check" CHECK ("action" IN ('view', 'create', 'edit', 'approve', 'delete', 'export', 'sign_in', 'sign_in_failed', 'sign_out', 'security'));
ALTER TABLE "company_profile" ADD CONSTRAINT "company_profile_single_row" CHECK ("id" = 1);
ALTER TABLE "branding" ADD CONSTRAINT "branding_single_row" CHECK ("id" = 1);
ALTER TABLE "branding" ADD CONSTRAINT "branding_logo_size" CHECK ("logo" IS NULL OR octet_length("logo") <= 262144);
ALTER TABLE "security_settings" ADD CONSTRAINT "security_settings_single_row" CHECK ("id" = 1);
ALTER TABLE "number_series" ADD CONSTRAINT "number_series_reset_check" CHECK ("reset" IN ('yearly', 'never'));
ALTER TABLE "number_series" ADD CONSTRAINT "number_series_scope_check" CHECK ("scope" IN ('company', 'project'));
ALTER TABLE "number_series" ADD CONSTRAINT "number_series_start_check" CHECK ("start_at" >= 1);
ALTER TABLE "number_counters" ADD CONSTRAINT "number_counters_value_check" CHECK ("last_value" >= 1);
ALTER TABLE "approval_policy_versions" ADD CONSTRAINT "approval_policy_versions_mode_check" CHECK ("mode" IN ('single', 'chain'));
ALTER TABLE "approval_levels" ADD CONSTRAINT "approval_levels_amount_check" CHECK ("up_to_paise" IS NULL OR "up_to_paise" > 0);

-- The audit log is append-only: the application cannot change, delete or empty it. (The table
-- owner could still drop this trigger; a separate non-owner application account is Phase 34.)
CREATE FUNCTION "audit_events_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_events is append-only: % is not allowed', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER "audit_events_no_update_delete"
    BEFORE UPDATE OR DELETE ON "audit_events"
    FOR EACH ROW EXECUTE FUNCTION "audit_events_append_only"();
CREATE TRIGGER "audit_events_no_truncate"
    BEFORE TRUNCATE ON "audit_events"
    FOR EACH STATEMENT EXECUTE FUNCTION "audit_events_append_only"();

-- Default numbering series (DOCUMENT_TYPES in packages/shared/src/settings/numbering.ts).
INSERT INTO "number_series" ("key", "pattern", "reset", "scope", "start_at", "updated_at") VALUES
    ('indent', 'IND/{PROJECT}/{FY}/{SEQ:4}', 'yearly', 'project', 1, CURRENT_TIMESTAMP),
    ('rfq', 'RFQ/{FY}/{SEQ:4}', 'yearly', 'company', 1, CURRENT_TIMESTAMP),
    ('purchase_order', 'PO/{FY}/{SEQ:4}', 'yearly', 'company', 1, CURRENT_TIMESTAMP),
    ('goods_receipt', 'GRN/{PROJECT}/{FY}/{SEQ:4}', 'yearly', 'project', 1, CURRENT_TIMESTAMP),
    ('material_issue', 'MI/{PROJECT}/{FY}/{SEQ:4}', 'yearly', 'project', 1, CURRENT_TIMESTAMP),
    ('stock_transfer', 'TRF/{FY}/{SEQ:4}', 'yearly', 'company', 1, CURRENT_TIMESTAMP),
    ('hire_agreement', 'HIRE/{FY}/{SEQ:4}', 'yearly', 'company', 1, CURRENT_TIMESTAMP),
    ('vendor_bill', 'BILL/{FY}/{SEQ:5}', 'yearly', 'company', 1, CURRENT_TIMESTAMP),
    ('payment_voucher', 'PV/{FY}/{SEQ:5}', 'yearly', 'company', 1, CURRENT_TIMESTAMP),
    ('receipt_voucher', 'RV/{FY}/{SEQ:5}', 'yearly', 'company', 1, CURRENT_TIMESTAMP),
    ('debit_note', 'DN/{FYS}/{SEQ:4}', 'yearly', 'company', 1, CURRENT_TIMESTAMP),
    ('credit_note', 'CN/{FYS}/{SEQ:4}', 'yearly', 'company', 1, CURRENT_TIMESTAMP),
    ('journal', 'JV/{FY}/{SEQ:5}', 'yearly', 'company', 1, CURRENT_TIMESTAMP),
    ('site_fund_voucher', 'SFV/{PROJECT}/{FY}/{SEQ:4}', 'yearly', 'project', 1, CURRENT_TIMESTAMP),
    ('work_order', 'WO/{FY}/{SEQ:4}', 'yearly', 'company', 1, CURRENT_TIMESTAMP),
    ('sales_invoice', 'INV/{FYS}/{SEQ:5}', 'yearly', 'company', 1, CURRENT_TIMESTAMP),
    ('booking', 'BKG/{PROJECT}/{SEQ:4}', 'never', 'project', 1, CURRENT_TIMESTAMP);

-- Starting approval limits (DEFAULT_APPROVAL_POLICIES in packages/shared/src/settings/approvals.ts).
-- Demo defaults: verify with the company before go-live.
WITH v AS (
    INSERT INTO "approval_policy_versions" ("subject", "effective_from", "mode", "self_approval", "note", "updated_at")
    VALUES ('indent', DATE '2026-04-01', 'single', false, 'Starting limits (demo defaults): verify with the company before go-live.', CURRENT_TIMESTAMP)
    RETURNING "id"
)
INSERT INTO "approval_levels" ("version_id", "position", "role_key", "up_to_paise")
SELECT v."id", l.position, l.role_key, l.up_to FROM v, (VALUES
    (0, 'planning', 50000000::BIGINT),
    (1, 'director', NULL::BIGINT)
) AS l(position, role_key, up_to);
WITH v AS (
    INSERT INTO "approval_policy_versions" ("subject", "effective_from", "mode", "self_approval", "note", "updated_at")
    VALUES ('purchase_order', DATE '2026-04-01', 'single', false, 'Starting limits (demo defaults): verify with the company before go-live.', CURRENT_TIMESTAMP)
    RETURNING "id"
)
INSERT INTO "approval_levels" ("version_id", "position", "role_key", "up_to_paise")
SELECT v."id", l.position, l.role_key, l.up_to FROM v, (VALUES
    (0, 'director', NULL::BIGINT)
) AS l(position, role_key, up_to);
WITH v AS (
    INSERT INTO "approval_policy_versions" ("subject", "effective_from", "mode", "self_approval", "note", "updated_at")
    VALUES ('vendor_bill', DATE '2026-04-01', 'single', false, 'Starting limits (demo defaults): verify with the company before go-live.', CURRENT_TIMESTAMP)
    RETURNING "id"
)
INSERT INTO "approval_levels" ("version_id", "position", "role_key", "up_to_paise")
SELECT v."id", l.position, l.role_key, l.up_to FROM v, (VALUES
    (0, 'finance', 100000000::BIGINT),
    (1, 'director', NULL::BIGINT)
) AS l(position, role_key, up_to);
WITH v AS (
    INSERT INTO "approval_policy_versions" ("subject", "effective_from", "mode", "self_approval", "note", "updated_at")
    VALUES ('payment', DATE '2026-04-01', 'chain', false, 'Starting limits (demo defaults): verify with the company before go-live.', CURRENT_TIMESTAMP)
    RETURNING "id"
)
INSERT INTO "approval_levels" ("version_id", "position", "role_key", "up_to_paise")
SELECT v."id", l.position, l.role_key, l.up_to FROM v, (VALUES
    (0, 'finance', 20000000::BIGINT),
    (1, 'director', NULL::BIGINT)
) AS l(position, role_key, up_to);
WITH v AS (
    INSERT INTO "approval_policy_versions" ("subject", "effective_from", "mode", "self_approval", "note", "updated_at")
    VALUES ('journal', DATE '2026-04-01', 'single', false, 'Starting limits (demo defaults): verify with the company before go-live.', CURRENT_TIMESTAMP)
    RETURNING "id"
)
INSERT INTO "approval_levels" ("version_id", "position", "role_key", "up_to_paise")
SELECT v."id", l.position, l.role_key, l.up_to FROM v, (VALUES
    (0, 'finance', 10000000::BIGINT),
    (1, 'director', NULL::BIGINT)
) AS l(position, role_key, up_to);
WITH v AS (
    INSERT INTO "approval_policy_versions" ("subject", "effective_from", "mode", "self_approval", "note", "updated_at")
    VALUES ('site_fund_voucher', DATE '2026-04-01', 'single', false, 'Starting limits (demo defaults): verify with the company before go-live.', CURRENT_TIMESTAMP)
    RETURNING "id"
)
INSERT INTO "approval_levels" ("version_id", "position", "role_key", "up_to_paise")
SELECT v."id", l.position, l.role_key, l.up_to FROM v, (VALUES
    (0, 'finance', 5000000::BIGINT),
    (1, 'director', NULL::BIGINT)
) AS l(position, role_key, up_to);
WITH v AS (
    INSERT INTO "approval_policy_versions" ("subject", "effective_from", "mode", "self_approval", "note", "updated_at")
    VALUES ('work_order', DATE '2026-04-01', 'single', false, 'Starting limits (demo defaults): verify with the company before go-live.', CURRENT_TIMESTAMP)
    RETURNING "id"
)
INSERT INTO "approval_levels" ("version_id", "position", "role_key", "up_to_paise")
SELECT v."id", l.position, l.role_key, l.up_to FROM v, (VALUES
    (0, 'director', NULL::BIGINT)
) AS l(position, role_key, up_to);
WITH v AS (
    INSERT INTO "approval_policy_versions" ("subject", "effective_from", "mode", "self_approval", "note", "updated_at")
    VALUES ('estimate', DATE '2026-04-01', 'single', false, 'Starting limits (demo defaults): verify with the company before go-live.', CURRENT_TIMESTAMP)
    RETURNING "id"
)
INSERT INTO "approval_levels" ("version_id", "position", "role_key", "up_to_paise")
SELECT v."id", l.position, l.role_key, l.up_to FROM v, (VALUES
    (0, 'director', NULL::BIGINT)
) AS l(position, role_key, up_to);
