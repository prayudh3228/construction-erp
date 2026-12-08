-- CreateEnum
CREATE TYPE "indent_status" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "indent_priority" AS ENUM ('NORMAL', 'URGENT');

-- CreateTable
CREATE TABLE "indents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "block_id" UUID,
    "number" TEXT,
    "status" "indent_status" NOT NULL DEFAULT 'DRAFT',
    "priority" "indent_priority" NOT NULL DEFAULT 'NORMAL',
    "required_by" DATE NOT NULL,
    "purpose" TEXT,
    "total_paise" BIGINT NOT NULL DEFAULT 0,
    "indent_date" DATE,
    "round" INTEGER NOT NULL DEFAULT 0,
    "approval_policy_id" UUID,
    "route_amount_paise" BIGINT,
    "over_budget" BOOLEAN,
    "over_budget_reason" TEXT,
    "budget_check" JSONB,
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "submitted_by_id" UUID,
    "submitted_by_name" TEXT,
    "submitted_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "closed_by_id" UUID,
    "closed_by_name" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "indents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "indent_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "indent_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(15,3) NOT NULL,
    "rate_paise" BIGINT,
    "amount_paise" BIGINT,
    "cost_code_id" UUID,
    "remarks" TEXT,

    CONSTRAINT "indent_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "indent_approvals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "indent_id" UUID NOT NULL,
    "round" INTEGER NOT NULL,
    "step" INTEGER NOT NULL,
    "user_id" UUID NOT NULL,
    "user_name" TEXT NOT NULL,
    "role_key" TEXT NOT NULL,
    "role_name" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "indent_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "indent_over_budget" TEXT NOT NULL,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "purchase_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "indents_number_key" ON "indents"("number");

-- CreateIndex
CREATE INDEX "indents_project_id_status_idx" ON "indents"("project_id", "status");

-- CreateIndex
CREATE INDEX "indents_block_id_idx" ON "indents"("block_id");

-- CreateIndex
CREATE INDEX "indent_lines_cost_code_id_idx" ON "indent_lines"("cost_code_id");

-- CreateIndex
CREATE UNIQUE INDEX "indent_lines_indent_id_position_key" ON "indent_lines"("indent_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "indent_approvals_indent_id_round_step_key" ON "indent_approvals"("indent_id", "round", "step");

-- CreateIndex
CREATE UNIQUE INDEX "indent_approvals_indent_id_round_user_id_key" ON "indent_approvals"("indent_id", "round", "user_id");

-- AddForeignKey
ALTER TABLE "indents" ADD CONSTRAINT "indents_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "indents" ADD CONSTRAINT "indents_block_id_fkey" FOREIGN KEY ("block_id") REFERENCES "project_blocks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "indent_lines" ADD CONSTRAINT "indent_lines_indent_id_fkey" FOREIGN KEY ("indent_id") REFERENCES "indents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "indent_lines" ADD CONSTRAINT "indent_lines_cost_code_id_fkey" FOREIGN KEY ("cost_code_id") REFERENCES "cost_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "indent_approvals" ADD CONSTRAINT "indent_approvals_indent_id_fkey" FOREIGN KEY ("indent_id") REFERENCES "indents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Rules the database keeps, whatever the application does.

ALTER TABLE "indents"
  ADD CONSTRAINT "indents_total_check" CHECK ("total_paise" >= 0),
  ADD CONSTRAINT "indents_round_check" CHECK ("round" >= 0),
  ADD CONSTRAINT "indents_route_check" CHECK ("route_amount_paise" IS NULL OR "route_amount_paise" >= 0),
  ADD CONSTRAINT "indents_purpose_check" CHECK ("purpose" IS NULL OR length("purpose") <= 500),
  ADD CONSTRAINT "indents_approved_check" CHECK ("status" <> 'APPROVED' OR "approved_at" IS NOT NULL),
  ADD CONSTRAINT "indents_submitted_check" CHECK (
    "status" NOT IN ('SUBMITTED', 'APPROVED', 'REJECTED') OR (
      "number" IS NOT NULL AND "indent_date" IS NOT NULL AND "submitted_at" IS NOT NULL
      AND "approval_policy_id" IS NOT NULL AND "route_amount_paise" IS NOT NULL
      AND "over_budget" IS NOT NULL AND "budget_check" IS NOT NULL)),
  ADD CONSTRAINT "indents_closed_check" CHECK (
    "status" NOT IN ('REJECTED', 'CANCELLED') OR ("closed_at" IS NOT NULL AND "reason" IS NOT NULL)),
  ADD CONSTRAINT "indents_cancelled_numbered_check" CHECK ("status" <> 'CANCELLED' OR "number" IS NOT NULL);

-- Moves: draft -> submitted, or cancelled once numbered; submitted -> draft (withdrawn or
-- returned), approved or rejected; approved -> cancelled. Rejected and cancelled are final.
-- While submitted or approved the content holds still. The number, once given, never changes.
CREATE FUNCTION "indents_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' OR OLD."number" IS NOT NULL THEN
      RAISE EXCEPTION 'Only a draft indent never submitted can be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."number" IS NOT NULL THEN
      RAISE EXCEPTION 'An indent starts as an unnumbered draft' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."project_id" <> OLD."project_id" THEN
      RAISE EXCEPTION 'An indent cannot move to another project' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."number" IS NOT NULL AND NEW."number" IS DISTINCT FROM OLD."number" THEN
      RAISE EXCEPTION 'An indent number never changes' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('REJECTED', 'CANCELLED') THEN
      RAISE EXCEPTION 'A rejected or cancelled indent cannot change' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'DRAFT' AND NEW."status" NOT IN ('DRAFT', 'SUBMITTED', 'CANCELLED') THEN
      RAISE EXCEPTION 'A draft indent must be submitted first' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'DRAFT' AND NEW."status" = 'SUBMITTED' AND NOT EXISTS (
         SELECT 1 FROM "indent_lines" l WHERE l."indent_id" = OLD."id") THEN
      RAISE EXCEPTION 'An indent needs at least one line to be submitted' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'SUBMITTED' AND NEW."status" NOT IN ('SUBMITTED', 'DRAFT', 'APPROVED', 'REJECTED') THEN
      RAISE EXCEPTION 'A submitted indent must be decided first' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'SUBMITTED' AND NEW."status" = 'APPROVED' AND NOT EXISTS (
         SELECT 1 FROM "indent_approvals" a WHERE a."indent_id" = OLD."id" AND a."round" = OLD."round") THEN
      RAISE EXCEPTION 'An indent is approved only through its approvals' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'APPROVED' AND NEW."status" NOT IN ('APPROVED', 'CANCELLED') THEN
      RAISE EXCEPTION 'An approved indent can only be cancelled' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('SUBMITTED', 'APPROVED') AND NEW."status" <> 'DRAFT' AND (
         NEW."block_id" IS DISTINCT FROM OLD."block_id" OR NEW."required_by" <> OLD."required_by"
         OR NEW."priority" <> OLD."priority" OR NEW."purpose" IS DISTINCT FROM OLD."purpose"
         OR NEW."total_paise" <> OLD."total_paise" OR NEW."round" <> OLD."round"
         OR NEW."indent_date" IS DISTINCT FROM OLD."indent_date"
         OR NEW."approval_policy_id" IS DISTINCT FROM OLD."approval_policy_id"
         OR NEW."route_amount_paise" IS DISTINCT FROM OLD."route_amount_paise"
         OR NEW."over_budget" IS DISTINCT FROM OLD."over_budget"
         OR NEW."budget_check" IS DISTINCT FROM OLD."budget_check"
         OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at"
         OR (OLD."status" = 'APPROVED' AND NEW."approved_at" IS DISTINCT FROM OLD."approved_at")) THEN
      RAISE EXCEPTION 'A submitted or approved indent cannot change' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."block_id" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "project_blocks" b WHERE b."id" = NEW."block_id" AND b."project_id" = NEW."project_id") THEN
    RAISE EXCEPTION 'The block belongs to another project' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "indents_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "indents"
  FOR EACH ROW EXECUTE FUNCTION "indents_guard"();

ALTER TABLE "indent_lines"
  ADD CONSTRAINT "indent_lines_amount_check" CHECK (
    ("rate_paise" IS NULL) = ("amount_paise" IS NULL)
    AND "quantity" >= 0
    AND ("rate_paise" IS NULL OR "rate_paise" >= 0)
    AND ("amount_paise" IS NULL OR "amount_paise" >= 0)),
  ADD CONSTRAINT "indent_lines_description_check" CHECK (length(btrim("description")) BETWEEN 1 AND 2000),
  ADD CONSTRAINT "indent_lines_unit_check" CHECK (length(btrim("unit")) BETWEEN 1 AND 20),
  ADD CONSTRAINT "indent_lines_remarks_check" CHECK ("remarks" IS NULL OR length("remarks") <= 300),
  ADD CONSTRAINT "indent_lines_position_check" CHECK ("position" >= 1);

-- Lines change only while the indent is a draft.
CREATE FUNCTION "indent_lines_only_in_draft"() RETURNS trigger AS $$
DECLARE
  s "indent_status";
BEGIN
  SELECT "status" INTO s FROM "indents" WHERE "id" = COALESCE(NEW."indent_id", OLD."indent_id");
  IF s IS NOT NULL AND s <> 'DRAFT' THEN
    RAISE EXCEPTION 'Lines of a submitted, approved or closed indent cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."indent_id" <> OLD."indent_id" THEN
    RAISE EXCEPTION 'An indent line cannot move to another indent' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "indent_lines_only_in_draft"
  BEFORE INSERT OR UPDATE OR DELETE ON "indent_lines"
  FOR EACH ROW EXECUTE FUNCTION "indent_lines_only_in_draft"();

ALTER TABLE "indent_approvals"
  ADD CONSTRAINT "indent_approvals_step_check" CHECK ("step" >= 1 AND "round" >= 1);

-- Approvals are a record: given only while submitted, never changed; they go only with a
-- deleted draft.
CREATE FUNCTION "indent_approvals_guard"() RETURNS trigger AS $$
DECLARE
  s "indent_status";
  r INTEGER;
BEGIN
  SELECT "status", "round" INTO s, r FROM "indents" WHERE "id" = COALESCE(NEW."indent_id", OLD."indent_id");
  IF TG_OP = 'INSERT' THEN
    IF s IS DISTINCT FROM 'SUBMITTED' THEN
      RAISE EXCEPTION 'Only a submitted indent can be approved' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."round" <> r THEN
      RAISE EXCEPTION 'An approval belongs to the current round' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'An approval cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF s IS NOT NULL THEN
    RAISE EXCEPTION 'An approval cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "indent_approvals_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "indent_approvals"
  FOR EACH ROW EXECUTE FUNCTION "indent_approvals_guard"();

-- Purchase settings: one row; over-budget rule default "needs the top approver" (A123).
ALTER TABLE "purchase_settings"
  ADD CONSTRAINT "purchase_settings_single_row" CHECK ("id" = 1),
  ADD CONSTRAINT "purchase_settings_over_budget_check" CHECK ("indent_over_budget" IN ('top_approver', 'warn', 'block'));
INSERT INTO "purchase_settings" ("id", "indent_over_budget", "updated_at") VALUES (1, 'top_approver', CURRENT_TIMESTAMP);
