-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "actual_completion" DATE,
ADD COLUMN     "actual_start" DATE,
ADD COLUMN     "client_name" TEXT,
ADD COLUMN     "created_by_id" UUID,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "estimated_completion" DATE,
ADD COLUMN     "estimated_start" DATE,
ADD COLUMN     "site_address" TEXT,
ADD COLUMN     "state_code" TEXT,
ADD COLUMN     "status_changed_at" TIMESTAMPTZ(3),
ADD COLUMN     "status_note" TEXT;

-- CreateTable
CREATE TABLE "project_blocks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cost_codes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "unit" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "parent_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cost_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_blocks_project_id_code_key" ON "project_blocks"("project_id", "code");

-- CreateIndex
CREATE INDEX "cost_codes_parent_id_idx" ON "cost_codes"("parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "cost_codes_project_id_code_key" ON "cost_codes"("project_id", "code");

-- AddForeignKey
ALTER TABLE "project_blocks" ADD CONSTRAINT "project_blocks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_codes" ADD CONSTRAINT "cost_codes_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_codes" ADD CONSTRAINT "cost_codes_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "cost_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Phase 5 rules the database itself enforces (the API checks the same with friendlier messages).

-- Project codes go into document numbers: 2 to 12 capital letters, digits or hyphens (A75).
-- NOT VALID: older rows (only demo data so far) are not re-checked; new and changed rows are.
ALTER TABLE "projects"
  ADD CONSTRAINT "projects_code_format" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9-]{1,11}$') NOT VALID,
  ADD CONSTRAINT "projects_name_not_blank" CHECK (length(trim("name")) > 0),
  ADD CONSTRAINT "projects_estimated_dates_in_order"
    CHECK ("estimated_start" IS NULL OR "estimated_completion" IS NULL OR "estimated_completion" >= "estimated_start"),
  ADD CONSTRAINT "projects_actual_dates_in_order"
    CHECK ("actual_start" IS NULL OR "actual_completion" IS NULL OR "actual_completion" >= "actual_start");

-- The code never changes once the project exists: issued document numbers carry it.
CREATE FUNCTION "projects_code_is_fixed"() RETURNS trigger AS $$
BEGIN
  IF NEW."code" IS DISTINCT FROM OLD."code" THEN
    RAISE EXCEPTION 'A project code cannot be changed (project %)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "projects_code_is_fixed"
  BEFORE UPDATE OF "code" ON "projects"
  FOR EACH ROW EXECUTE FUNCTION "projects_code_is_fixed"();

ALTER TABLE "project_blocks"
  ADD CONSTRAINT "project_blocks_code_format" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9-]{0,7}$'),
  ADD CONSTRAINT "project_blocks_kind_known" CHECK ("kind" IN ('tower', 'wing', 'phase', 'other')),
  ADD CONSTRAINT "project_blocks_name_not_blank" CHECK (length(trim("name")) > 0);

-- Cost codes: dotted, up to four levels of 1 to 6 capital letters or digits (A81).
ALTER TABLE "cost_codes"
  ADD CONSTRAINT "cost_codes_code_format" CHECK ("code" ~ '^[A-Z0-9]{1,6}(\.[A-Z0-9]{1,6}){0,3}$'),
  ADD CONSTRAINT "cost_codes_name_not_blank" CHECK (length(trim("name")) > 0),
  ADD CONSTRAINT "cost_codes_not_own_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

-- The (project_id, code) index does not cover standard codes (project_id NULL), so add this one.
CREATE UNIQUE INDEX "cost_codes_standard_code_key" ON "cost_codes"("code") WHERE "project_id" IS NULL;

-- A code's own code, project and heading never change (delete and add again while unused).
CREATE FUNCTION "cost_codes_identity_is_fixed"() RETURNS trigger AS $$
BEGIN
  IF NEW."code" IS DISTINCT FROM OLD."code"
     OR NEW."project_id" IS DISTINCT FROM OLD."project_id"
     OR NEW."parent_id" IS DISTINCT FROM OLD."parent_id" THEN
    RAISE EXCEPTION 'A cost code''s code, project and heading cannot be changed (cost code %)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "cost_codes_identity_is_fixed"
  BEFORE UPDATE OF "code", "project_id", "parent_id" ON "cost_codes"
  FOR EACH ROW EXECUTE FUNCTION "cost_codes_identity_is_fixed"();

-- A heading must be a standard code or a code of the same project, and the code must be its
-- heading's code plus one more part.
CREATE FUNCTION "cost_codes_parent_fits"() RETURNS trigger AS $$
DECLARE
  parent RECORD;
BEGIN
  IF NEW."parent_id" IS NULL THEN
    IF position('.' in NEW."code") > 0 THEN
      RAISE EXCEPTION 'Cost code % needs its heading', NEW."code" USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  SELECT "code", "project_id" INTO parent FROM "cost_codes" WHERE "id" = NEW."parent_id";
  IF parent."project_id" IS NOT NULL AND parent."project_id" IS DISTINCT FROM NEW."project_id" THEN
    RAISE EXCEPTION 'Cost code % cannot sit under another project''s code', NEW."code"
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."code" !~ ('^' || replace(parent."code", '.', '\.') || '\.[A-Z0-9]{1,6}$') THEN
    RAISE EXCEPTION 'Cost code % does not fit under %', NEW."code", parent."code"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "cost_codes_parent_fits"
  BEFORE INSERT ON "cost_codes"
  FOR EACH ROW EXECUTE FUNCTION "cost_codes_parent_fits"();
