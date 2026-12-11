CREATE TYPE "manual_journal_status" AS ENUM ('DRAFT','SUBMITTED','APPROVED','REJECTED','CANCELLED');
CREATE TYPE "journal_account_type" AS ENUM ('ASSET','LIABILITY','EQUITY','INCOME','EXPENSE');

CREATE TABLE "journal_accounts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "code" TEXT NOT NULL, "name" TEXT NOT NULL,
  "type" "journal_account_type" NOT NULL, "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "journal_accounts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "journal_accounts_code_nonempty" CHECK (length(trim("code")) > 0),
  CONSTRAINT "journal_accounts_name_nonempty" CHECK (length(trim("name")) > 0)
);
CREATE UNIQUE INDEX "journal_accounts_code_key" ON "journal_accounts" (lower(trim("code")));

CREATE TABLE "manual_journals" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "number" TEXT, "date" DATE NOT NULL,
  "reference" TEXT, "narration" TEXT NOT NULL, "total_paise" BIGINT NOT NULL,
  "status" "manual_journal_status" NOT NULL DEFAULT 'DRAFT', "approval_policy_id" UUID,
  "route_amount_paise" BIGINT, "round" INTEGER NOT NULL DEFAULT 0,
  "created_by_id" UUID NOT NULL, "created_by_name" TEXT NOT NULL,
  "submitted_by_id" UUID, "submitted_by_name" TEXT, "submitted_at" TIMESTAMPTZ(3),
  "approved_by_id" UUID, "approved_by_name" TEXT, "approved_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "manual_journals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "manual_journals_total_positive" CHECK ("total_paise" > 0),
  CONSTRAINT "manual_journals_number_nonempty" CHECK ("number" IS NULL OR length(trim("number")) > 0),
  CONSTRAINT "manual_journals_approval_policy_id_fkey" FOREIGN KEY ("approval_policy_id") REFERENCES "approval_policy_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "manual_journals_number_key" ON "manual_journals"("number");
CREATE INDEX "manual_journals_date_status_idx" ON "manual_journals"("date","status");

CREATE TABLE "journal_lines" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "journal_id" UUID NOT NULL, "position" INTEGER NOT NULL,
  "account_id" UUID NOT NULL, "memo" TEXT, "project_id" UUID, "cost_code_id" UUID,
  "debit_paise" BIGINT NOT NULL DEFAULT 0, "credit_paise" BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "journal_lines_journal_id_fkey" FOREIGN KEY ("journal_id") REFERENCES "manual_journals"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "journal_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "journal_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "journal_lines_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "journal_lines_cost_code_id_fkey" FOREIGN KEY ("cost_code_id") REFERENCES "cost_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "journal_lines_position_positive" CHECK ("position" > 0),
  CONSTRAINT "journal_lines_amount_one_side" CHECK (("debit_paise" > 0 AND "credit_paise" = 0) OR ("credit_paise" > 0 AND "debit_paise" = 0))
);
CREATE UNIQUE INDEX "journal_lines_journal_position_key" ON "journal_lines"("journal_id","position");

CREATE TABLE "manual_journal_approvals" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "journal_id" UUID NOT NULL, "round" INTEGER NOT NULL,
  "step" INTEGER NOT NULL, "user_id" UUID NOT NULL, "user_name" TEXT NOT NULL,
  "role_key" TEXT NOT NULL, "role_name" TEXT NOT NULL, "note" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "manual_journal_approvals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "manual_journal_approvals_journal_id_fkey" FOREIGN KEY ("journal_id") REFERENCES "manual_journals"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "manual_journal_approvals_journal_round_step_key" ON "manual_journal_approvals"("journal_id","round","step");
CREATE UNIQUE INDEX "manual_journal_approvals_journal_round_user_key" ON "manual_journal_approvals"("journal_id","round","user_id");

INSERT INTO "journal_accounts" ("code","name","type") VALUES
 ('1000','Cash and bank','ASSET'),('1100','Trade receivables','ASSET'),('1200','Input GST','ASSET'),
 ('2000','Trade payables','LIABILITY'),('2100','Output GST','LIABILITY'),('3000','Owner capital','EQUITY'),
 ('4000','Construction revenue','INCOME'),('5000','Materials expense','EXPENSE'),('5100','Labour expense','EXPENSE'),
 ('5200','Site overheads','EXPENSE'),('5300','Plant and equipment expense','EXPENSE');

INSERT INTO "approval_policy_versions" ("id","subject","effective_from","mode","self_approval","note","updated_at")
VALUES (gen_random_uuid(),'journal','2026-04-01','single',false,'Demo manual journal limits; verify with the company before go-live.',CURRENT_TIMESTAMP)
ON CONFLICT ("subject","effective_from") DO NOTHING;
INSERT INTO "approval_levels" ("version_id","position","role_key","up_to_paise")
SELECT p."id",1,r."key",5000000000 FROM "approval_policy_versions" p CROSS JOIN "roles" r
WHERE p."subject"='journal' AND p."effective_from"='2026-04-01' AND r."key"='finance'
AND NOT EXISTS (SELECT 1 FROM "approval_levels" l WHERE l."version_id"=p."id");
INSERT INTO "approval_levels" ("version_id","position","role_key","up_to_paise")
SELECT p."id",2,r."key",NULL FROM "approval_policy_versions" p CROSS JOIN "roles" r
WHERE p."subject"='journal' AND p."effective_from"='2026-04-01' AND r."key"='director'
AND NOT EXISTS (SELECT 1 FROM "approval_levels" l WHERE l."version_id"=p."id" AND l."position"=2);

CREATE OR REPLACE FUNCTION protect_manual_journal_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'manual_journal_approvals' THEN RAISE EXCEPTION 'Journal approval history is append only'; END IF;
  IF OLD."status" IN ('APPROVED','CANCELLED') THEN RAISE EXCEPTION 'Posted journals are immutable'; END IF;
  IF OLD."status" <> 'DRAFT' AND (NEW."date",NEW."reference",NEW."narration",NEW."total_paise") IS DISTINCT FROM (OLD."date",OLD."reference",OLD."narration",OLD."total_paise") THEN RAISE EXCEPTION 'Submitted journals are locked'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER manual_journal_guard BEFORE UPDATE ON "manual_journals" FOR EACH ROW EXECUTE FUNCTION protect_manual_journal_history();
CREATE TRIGGER manual_journal_approvals_guard BEFORE UPDATE OR DELETE ON "manual_journal_approvals" FOR EACH ROW EXECUTE FUNCTION protect_manual_journal_history();

CREATE OR REPLACE FUNCTION guard_journal_line_edit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_status "manual_journal_status";
BEGIN
  SELECT "status" INTO parent_status FROM "manual_journals" WHERE "id" = COALESCE(NEW."journal_id",OLD."journal_id") FOR UPDATE;
  IF parent_status <> 'DRAFT' THEN RAISE EXCEPTION 'Journal lines are locked after submission'; END IF;
  RETURN COALESCE(NEW,OLD);
END $$;
CREATE TRIGGER journal_line_guard BEFORE INSERT OR UPDATE OR DELETE ON "journal_lines" FOR EACH ROW EXECUTE FUNCTION guard_journal_line_edit();

