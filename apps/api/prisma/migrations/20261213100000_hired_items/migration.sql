-- Phase 15: hire agreements, dated approvals and append-only equipment use/return logs.
CREATE TYPE "hire_agreement_status" AS ENUM ('DRAFT','SUBMITTED','APPROVED','ACTIVE','RETURNED','CLOSED','CANCELLED');

CREATE TABLE "hire_agreements" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "project_id" UUID NOT NULL, "vendor_id" UUID NOT NULL,
  "number" TEXT, "description" TEXT NOT NULL, "unit" TEXT NOT NULL, "quantity" DECIMAL(15,3) NOT NULL,
  "billing_period" TEXT NOT NULL, "billing_periods" INTEGER NOT NULL, "rate_paise" BIGINT NOT NULL, "start_on" DATE NOT NULL,
  "expected_return" DATE NOT NULL, "actual_return" DATE, "terms" TEXT NOT NULL DEFAULT '',
  "status" "hire_agreement_status" NOT NULL DEFAULT 'DRAFT', "approval_policy_id" UUID,
  "route_amount_paise" BIGINT, "round" INTEGER NOT NULL DEFAULT 0,
  "created_by_id" UUID NOT NULL, "created_by_name" TEXT NOT NULL,
  "submitted_by_id" UUID, "submitted_by_name" TEXT, "submitted_at" TIMESTAMPTZ(3),
  "approved_by_id" UUID, "approved_by_name" TEXT, "approved_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "hire_agreements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hire_agreements_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "hire_agreements_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "hire_agreements_approval_policy_id_fkey" FOREIGN KEY ("approval_policy_id") REFERENCES "approval_policy_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "hire_agreements_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "hire_agreements_rate_check" CHECK ("rate_paise" >= 0),
  CONSTRAINT "hire_agreements_billing_period_check" CHECK ("billing_period" IN ('daily','weekly','monthly') AND "billing_periods" > 0),
  CONSTRAINT "hire_agreements_dates_check" CHECK ("start_on" <= "expected_return" AND ("actual_return" IS NULL OR "actual_return" >= "start_on")),
  CONSTRAINT "hire_agreements_route_check" CHECK ("route_amount_paise" IS NULL OR "route_amount_paise" >= 0)
);
CREATE UNIQUE INDEX "hire_agreements_number_key" ON "hire_agreements"("number");
CREATE INDEX "hire_agreements_project_id_status_idx" ON "hire_agreements"("project_id","status");
CREATE INDEX "hire_agreements_vendor_id_idx" ON "hire_agreements"("vendor_id");

CREATE TABLE "hire_agreement_approvals" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "agreement_id" UUID NOT NULL, "round" INTEGER NOT NULL,
  "step" INTEGER NOT NULL, "user_id" UUID NOT NULL, "user_name" TEXT NOT NULL, "role_key" TEXT NOT NULL,
  "role_name" TEXT NOT NULL, "note" TEXT, "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hire_agreement_approvals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hire_agreement_approvals_agreement_id_fkey" FOREIGN KEY ("agreement_id") REFERENCES "hire_agreements"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "hire_agreement_approvals_agreement_round_step_key" ON "hire_agreement_approvals"("agreement_id","round","step");
CREATE UNIQUE INDEX "hire_agreement_approvals_agreement_round_user_key" ON "hire_agreement_approvals"("agreement_id","round","user_id");

CREATE TABLE "hire_logs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "agreement_id" UUID NOT NULL, "event_type" TEXT NOT NULL,
  "occurred_on" DATE NOT NULL, "quantity" DECIMAL(15,3), "note" TEXT,
  "created_by_id" UUID NOT NULL, "created_by_name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hire_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hire_logs_agreement_id_fkey" FOREIGN KEY ("agreement_id") REFERENCES "hire_agreements"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hire_logs_quantity_check" CHECK ("quantity" IS NULL OR "quantity" >= 0),
  CONSTRAINT "hire_logs_event_type_check" CHECK ("event_type" IN ('DELIVERED','USAGE','RETURNED','NOTE'))
);
CREATE INDEX "hire_logs_agreement_id_occurred_on_idx" ON "hire_logs"("agreement_id","occurred_on");

CREATE TABLE "hire_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "default_terms" TEXT NOT NULL DEFAULT '',
  "updated_by_id" UUID, "updated_by_name" TEXT, "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hire_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hire_settings_singleton_check" CHECK ("id" = 1)
);
INSERT INTO "hire_settings" ("id","default_terms") VALUES (1,'Demo terms: transport, operator, fuel and overtime are included only when stated. Verify and edit before approval.');

CREATE FUNCTION "hire_log_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'hire logs are append-only'; END; $$;
CREATE TRIGGER "hire_logs_no_update_delete" BEFORE UPDATE OR DELETE ON "hire_logs" FOR EACH ROW EXECUTE FUNCTION "hire_log_append_only"();

CREATE FUNCTION "hire_agreement_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'DRAFT' AND
    (to_jsonb(NEW) - ARRAY['status','updated_at','actual_return','submitted_by_id','submitted_by_name','submitted_at','approved_by_id','approved_by_name','approved_at']::text[]) IS DISTINCT FROM
    (to_jsonb(OLD) - ARRAY['status','updated_at','actual_return','submitted_by_id','submitted_by_name','submitted_at','approved_by_id','approved_by_name','approved_at']::text[]) THEN
    RAISE EXCEPTION 'hire agreement terms are locked after submission';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "hire_agreements_guard" BEFORE UPDATE ON "hire_agreements" FOR EACH ROW EXECUTE FUNCTION "hire_agreement_guard"();

-- Admin-editable demo approval limits. Dates are versioned like all other approval policies.
WITH v AS (
  INSERT INTO "approval_policy_versions" ("subject","effective_from","mode","self_approval","note","updated_at")
  VALUES ('hire_agreement', DATE '2026-12-10', 'single', false,
    'Demo limits: Stores up to ₹5,00,000, then Director. Admin can edit dated limits; verify with the company before go-live.', CURRENT_TIMESTAMP)
  RETURNING "id"
)
INSERT INTO "approval_levels" ("version_id","position","role_key","up_to_paise")
SELECT v."id", l.position, l.role_key, l.up_to FROM v, (VALUES
  (0, 'stores', 50000000::BIGINT),
  (1, 'director', NULL::BIGINT)
) AS l(position, role_key, up_to);
