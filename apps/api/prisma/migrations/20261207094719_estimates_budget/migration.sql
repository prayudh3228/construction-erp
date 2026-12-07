-- CreateEnum
CREATE TYPE "estimate_status" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'SUPERSEDED');

-- CreateTable
CREATE TABLE "estimates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "status" "estimate_status" NOT NULL DEFAULT 'DRAFT',
    "note" TEXT,
    "source" TEXT NOT NULL,
    "source_label" TEXT NOT NULL,
    "total_paise" BIGINT NOT NULL DEFAULT 0,
    "estimate_date" DATE,
    "round" INTEGER NOT NULL DEFAULT 0,
    "approval_policy_id" UUID,
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "submitted_by_id" UUID,
    "submitted_by_name" TEXT,
    "submitted_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "return_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "estimates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "estimate_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "estimate_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "item_ref" TEXT,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(15,3) NOT NULL,
    "rate_paise" BIGINT,
    "amount_paise" BIGINT,
    "cost_code_id" UUID,

    CONSTRAINT "estimate_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "estimate_approvals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "estimate_id" UUID NOT NULL,
    "round" INTEGER NOT NULL,
    "step" INTEGER NOT NULL,
    "user_id" UUID NOT NULL,
    "user_name" TEXT NOT NULL,
    "role_key" TEXT NOT NULL,
    "role_name" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "estimate_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "estimates_project_id_version_key" ON "estimates"("project_id", "version");

-- CreateIndex
CREATE INDEX "estimate_lines_cost_code_id_idx" ON "estimate_lines"("cost_code_id");

-- CreateIndex
CREATE UNIQUE INDEX "estimate_lines_estimate_id_position_key" ON "estimate_lines"("estimate_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "estimate_approvals_estimate_id_round_step_key" ON "estimate_approvals"("estimate_id", "round", "step");

-- CreateIndex
CREATE UNIQUE INDEX "estimate_approvals_estimate_id_round_user_id_key" ON "estimate_approvals"("estimate_id", "round", "user_id");

-- AddForeignKey
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estimate_lines" ADD CONSTRAINT "estimate_lines_estimate_id_fkey" FOREIGN KEY ("estimate_id") REFERENCES "estimates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estimate_lines" ADD CONSTRAINT "estimate_lines_cost_code_id_fkey" FOREIGN KEY ("cost_code_id") REFERENCES "cost_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estimate_approvals" ADD CONSTRAINT "estimate_approvals_estimate_id_fkey" FOREIGN KEY ("estimate_id") REFERENCES "estimates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Rules the database keeps, whatever the application does.

-- One budget baseline (approved estimate) per project, and one version being worked on at a time.
CREATE UNIQUE INDEX "estimates_one_approved_per_project" ON "estimates" ("project_id") WHERE "status" = 'APPROVED';
CREATE UNIQUE INDEX "estimates_one_open_per_project" ON "estimates" ("project_id") WHERE "status" IN ('DRAFT', 'SUBMITTED');

ALTER TABLE "estimates"
  ADD CONSTRAINT "estimates_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "estimates_total_check" CHECK ("total_paise" >= 0),
  ADD CONSTRAINT "estimates_round_check" CHECK ("round" >= 0),
  ADD CONSTRAINT "estimates_source_check" CHECK ("source" IN ('blank', 'boq', 'estimate')),
  ADD CONSTRAINT "estimates_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 120),
  ADD CONSTRAINT "estimates_approved_check" CHECK (("status" IN ('APPROVED', 'SUPERSEDED')) = ("approved_at" IS NOT NULL)),
  ADD CONSTRAINT "estimates_submitted_check" CHECK (
    "status" = 'DRAFT' OR ("estimate_date" IS NOT NULL AND "submitted_at" IS NOT NULL AND "approval_policy_id" IS NOT NULL));

-- Moves: draft -> submitted; submitted -> draft (withdrawn or returned) or approved;
-- approved -> superseded. While submitted or approved the content holds still; superseded is final.
CREATE FUNCTION "estimates_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'Only a draft estimate can be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."project_id" <> OLD."project_id" OR NEW."version" <> OLD."version" THEN
    RAISE EXCEPTION 'An estimate cannot move to another project or version' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'SUPERSEDED' THEN
    RAISE EXCEPTION 'A superseded estimate cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" NOT IN ('DRAFT', 'SUBMITTED') THEN
    RAISE EXCEPTION 'A draft estimate must be submitted first' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'SUBMITTED' AND NEW."status" NOT IN ('SUBMITTED', 'DRAFT', 'APPROVED') THEN
    RAISE EXCEPTION 'A submitted estimate must be approved first' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'SUBMITTED' AND NEW."status" = 'APPROVED' AND NOT EXISTS (
       SELECT 1 FROM "estimate_approvals" a WHERE a."estimate_id" = OLD."id" AND a."round" = OLD."round") THEN
    RAISE EXCEPTION 'An estimate is approved only through its approvals' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'APPROVED' AND NEW."status" <> 'SUPERSEDED' THEN
    RAISE EXCEPTION 'An approved estimate cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" IN ('SUBMITTED', 'APPROVED') AND NEW."status" <> 'DRAFT' AND (
       NEW."title" <> OLD."title" OR NEW."note" IS DISTINCT FROM OLD."note"
       OR NEW."total_paise" <> OLD."total_paise" OR NEW."round" <> OLD."round"
       OR NEW."estimate_date" IS DISTINCT FROM OLD."estimate_date"
       OR NEW."approval_policy_id" IS DISTINCT FROM OLD."approval_policy_id"
       OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at"
       OR (OLD."status" = 'APPROVED' AND NEW."approved_at" IS DISTINCT FROM OLD."approved_at")) THEN
    RAISE EXCEPTION 'A submitted or approved estimate cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "estimates_guard"
  BEFORE UPDATE OR DELETE ON "estimates"
  FOR EACH ROW EXECUTE FUNCTION "estimates_guard"();

ALTER TABLE "estimate_lines"
  ADD CONSTRAINT "estimate_lines_amount_check" CHECK (
    ("rate_paise" IS NULL) = ("amount_paise" IS NULL)
    AND "quantity" >= 0
    AND ("rate_paise" IS NULL OR "rate_paise" >= 0)
    AND ("amount_paise" IS NULL OR "amount_paise" >= 0)),
  ADD CONSTRAINT "estimate_lines_description_check" CHECK (length(btrim("description")) BETWEEN 1 AND 2000),
  ADD CONSTRAINT "estimate_lines_unit_check" CHECK (length(btrim("unit")) BETWEEN 1 AND 20),
  ADD CONSTRAINT "estimate_lines_position_check" CHECK ("position" >= 1);

-- Lines change only while the estimate is a draft.
CREATE FUNCTION "estimate_lines_only_in_draft"() RETURNS trigger AS $$
DECLARE
  s "estimate_status";
BEGIN
  SELECT "status" INTO s FROM "estimates" WHERE "id" = COALESCE(NEW."estimate_id", OLD."estimate_id");
  IF s IS NOT NULL AND s <> 'DRAFT' THEN
    RAISE EXCEPTION 'Lines of a submitted or approved estimate cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."estimate_id" <> OLD."estimate_id" THEN
    RAISE EXCEPTION 'An estimate line cannot move to another estimate' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "estimate_lines_only_in_draft"
  BEFORE INSERT OR UPDATE OR DELETE ON "estimate_lines"
  FOR EACH ROW EXECUTE FUNCTION "estimate_lines_only_in_draft"();

ALTER TABLE "estimate_approvals"
  ADD CONSTRAINT "estimate_approvals_step_check" CHECK ("step" >= 1 AND "round" >= 1);

-- Approvals are a record: given only while submitted, never changed; they go only with a
-- deleted draft.
CREATE FUNCTION "estimate_approvals_guard"() RETURNS trigger AS $$
DECLARE
  s "estimate_status";
BEGIN
  SELECT "status" INTO s FROM "estimates" WHERE "id" = COALESCE(NEW."estimate_id", OLD."estimate_id");
  IF TG_OP = 'INSERT' THEN
    IF s IS DISTINCT FROM 'SUBMITTED' THEN
      RAISE EXCEPTION 'Only a submitted estimate can be approved' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'An approval cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF s IS NOT NULL AND s <> 'DRAFT' THEN
    RAISE EXCEPTION 'An approval cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "estimate_approvals_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "estimate_approvals"
  FOR EACH ROW EXECUTE FUNCTION "estimate_approvals_guard"();
