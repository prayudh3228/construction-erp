-- CreateEnum
CREATE TYPE "intake_status" AS ENUM ('OPEN', 'APPROVED', 'DECLINED', 'CONVERTED');

-- CreateEnum
CREATE TYPE "boq_status" AS ENUM ('DRAFT', 'APPROVED', 'SUPERSEDED');

-- CreateTable
CREATE TABLE "project_intakes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" "project_type" NOT NULL,
    "source" TEXT NOT NULL,
    "status" "intake_status" NOT NULL DEFAULT 'OPEN',
    "received_on" DATE NOT NULL,
    "due_on" DATE,
    "city" TEXT NOT NULL,
    "state_code" TEXT,
    "site_address" TEXT,
    "client_name" TEXT,
    "client_party_id" UUID,
    "contact_person" TEXT,
    "contact_phone" TEXT,
    "estimated_value" BIGINT,
    "estimated_start" DATE,
    "estimated_completion" DATE,
    "scope" TEXT,
    "decision_note" TEXT,
    "decided_at" TIMESTAMPTZ(3),
    "decided_by_id" UUID,
    "decided_by_name" TEXT,
    "project_id" UUID,
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_intakes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_folders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "document_folders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID,
    "folder_id" UUID,
    "intake_id" UUID,
    "title" TEXT NOT NULL,
    "version_count" INTEGER NOT NULL DEFAULT 1,
    "deleted_at" TIMESTAMPTZ(3),
    "deleted_by_id" UUID,
    "deleted_by_name" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "document_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "note" TEXT,
    "uploaded_by_id" UUID,
    "uploaded_by_name" TEXT,
    "uploaded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "default_folders" TEXT[],
    "max_file_mb" INTEGER NOT NULL,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "document_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boqs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "status" "boq_status" NOT NULL DEFAULT 'DRAFT',
    "source_file_name" TEXT,
    "note" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "approved_by_id" UUID,
    "approved_by_name" TEXT,
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "boqs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boq_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "boq_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "level" INTEGER,
    "item_ref" TEXT,
    "description" TEXT NOT NULL,
    "unit" TEXT,
    "quantity" DECIMAL(15,3),
    "rate_paise" BIGINT,
    "amount_paise" BIGINT,
    "cost_code_id" UUID,
    "source_line" INTEGER,

    CONSTRAINT "boq_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_intakes_number_key" ON "project_intakes"("number");

-- CreateIndex
CREATE UNIQUE INDEX "project_intakes_project_id_key" ON "project_intakes"("project_id");

-- CreateIndex
CREATE INDEX "project_intakes_status_idx" ON "project_intakes"("status");

-- CreateIndex
CREATE INDEX "project_intakes_client_party_id_idx" ON "project_intakes"("client_party_id");

-- CreateIndex
CREATE INDEX "document_folders_project_id_idx" ON "document_folders"("project_id");

-- CreateIndex
CREATE INDEX "document_folders_parent_id_idx" ON "document_folders"("parent_id");

-- CreateIndex
CREATE INDEX "documents_project_id_folder_id_idx" ON "documents"("project_id", "folder_id");

-- CreateIndex
CREATE INDEX "documents_intake_id_idx" ON "documents"("intake_id");

-- CreateIndex
CREATE UNIQUE INDEX "document_versions_storage_key_key" ON "document_versions"("storage_key");

-- CreateIndex
CREATE INDEX "document_versions_sha256_idx" ON "document_versions"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "document_versions_document_id_version_no_key" ON "document_versions"("document_id", "version_no");

-- CreateIndex
CREATE UNIQUE INDEX "boqs_project_id_revision_key" ON "boqs"("project_id", "revision");

-- CreateIndex
CREATE INDEX "boq_items_cost_code_id_idx" ON "boq_items"("cost_code_id");

-- CreateIndex
CREATE UNIQUE INDEX "boq_items_boq_id_position_key" ON "boq_items"("boq_id", "position");

-- AddForeignKey
ALTER TABLE "project_intakes" ADD CONSTRAINT "project_intakes_client_party_id_fkey" FOREIGN KEY ("client_party_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_intakes" ADD CONSTRAINT "project_intakes_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_folders" ADD CONSTRAINT "document_folders_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_folders" ADD CONSTRAINT "document_folders_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "document_folders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "document_folders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_intake_id_fkey" FOREIGN KEY ("intake_id") REFERENCES "project_intakes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boqs" ADD CONSTRAINT "boqs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boq_items" ADD CONSTRAINT "boq_items_boq_id_fkey" FOREIGN KEY ("boq_id") REFERENCES "boqs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boq_items" ADD CONSTRAINT "boq_items_cost_code_id_fkey" FOREIGN KEY ("cost_code_id") REFERENCES "cost_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Phase 7 rules the database keeps, whatever the application does.

-- Intakes
ALTER TABLE "project_intakes"
  ADD CONSTRAINT "project_intakes_source_check" CHECK ("source" IN ('tender', 'client_enquiry', 'referral', 'repeat_client', 'own_land', 'joint_development', 'other')),
  ADD CONSTRAINT "project_intakes_value_check" CHECK ("estimated_value" IS NULL OR "estimated_value" >= 0),
  ADD CONSTRAINT "project_intakes_converted_check" CHECK (("status" = 'CONVERTED') = ("project_id" IS NOT NULL));

-- A converted intake is final: it keeps its project and its contents (a party merge may still
-- move its client).
CREATE FUNCTION "project_intakes_converted_is_final"() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'CONVERTED' AND (
       NEW."status" IS DISTINCT FROM OLD."status" OR NEW."project_id" IS DISTINCT FROM OLD."project_id"
       OR NEW."title" IS DISTINCT FROM OLD."title" OR NEW."number" IS DISTINCT FROM OLD."number") THEN
    RAISE EXCEPTION 'A converted intake cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "project_intakes_converted_is_final"
  BEFORE UPDATE ON "project_intakes"
  FOR EACH ROW EXECUTE FUNCTION "project_intakes_converted_is_final"();

CREATE FUNCTION "project_intakes_converted_not_deleted"() RETURNS trigger AS $$
BEGIN
  IF OLD."status" = 'CONVERTED' THEN
    RAISE EXCEPTION 'A converted intake cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "project_intakes_converted_not_deleted"
  BEFORE DELETE ON "project_intakes"
  FOR EACH ROW EXECUTE FUNCTION "project_intakes_converted_not_deleted"();

-- Folders: unique names among siblings ignoring case; parent in the same project.
CREATE UNIQUE INDEX "document_folders_sibling_name_key" ON "document_folders"
  ("project_id", COALESCE("parent_id", '00000000-0000-0000-0000-000000000000'::uuid), lower("name"));
ALTER TABLE "document_folders"
  ADD CONSTRAINT "document_folders_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 60),
  ADD CONSTRAINT "document_folders_not_own_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

CREATE FUNCTION "document_folders_same_project"() RETURNS trigger AS $$
BEGIN
  IF NEW."parent_id" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "document_folders" p WHERE p."id" = NEW."parent_id" AND p."project_id" = NEW."project_id") THEN
    RAISE EXCEPTION 'A folder and its parent must belong to the same project' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."project_id" <> OLD."project_id" THEN
    RAISE EXCEPTION 'A folder cannot move to another project' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "document_folders_same_project"
  BEFORE INSERT OR UPDATE ON "document_folders"
  FOR EACH ROW EXECUTE FUNCTION "document_folders_same_project"();

-- Documents: in a project folder, or on an intake; the folder is in the document's project.
ALTER TABLE "documents"
  ADD CONSTRAINT "documents_owner_check" CHECK (
    ("project_id" IS NOT NULL AND "folder_id" IS NOT NULL AND "intake_id" IS NULL)
    OR ("intake_id" IS NOT NULL AND "project_id" IS NULL AND "folder_id" IS NULL)),
  ADD CONSTRAINT "documents_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 160),
  ADD CONSTRAINT "documents_version_count_check" CHECK ("version_count" >= 1);

CREATE FUNCTION "documents_folder_in_project"() RETURNS trigger AS $$
BEGIN
  IF NEW."folder_id" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "document_folders" f WHERE f."id" = NEW."folder_id" AND f."project_id" = NEW."project_id") THEN
    RAISE EXCEPTION 'A document''s folder must be in its project' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "documents_folder_in_project"
  BEFORE INSERT OR UPDATE ON "documents"
  FOR EACH ROW EXECUTE FUNCTION "documents_folder_in_project"();

-- Versions are a record: never changed or removed.
ALTER TABLE "document_versions"
  ADD CONSTRAINT "document_versions_size_check" CHECK ("size_bytes" > 0),
  ADD CONSTRAINT "document_versions_no_check" CHECK ("version_no" >= 1);
CREATE FUNCTION "document_versions_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Document versions cannot be changed or removed' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "document_versions_append_only"
  BEFORE UPDATE OR DELETE ON "document_versions"
  FOR EACH ROW EXECUTE FUNCTION "document_versions_append_only"();

-- Settings: one row. Starting values (verify with the company before go-live).
ALTER TABLE "document_settings"
  ADD CONSTRAINT "document_settings_one_row" CHECK ("id" = 1),
  ADD CONSTRAINT "document_settings_max_check" CHECK ("max_file_mb" BETWEEN 1 AND 100);
INSERT INTO "document_settings" ("id", "default_folders", "max_file_mb", "updated_at") VALUES
  (1, ARRAY['Tender and intake', 'Contract and agreements', 'Drawings', 'BOQ and estimates', 'Approvals and permits', 'Correspondence', 'Site photos'], 25, CURRENT_TIMESTAMP);

-- Existing projects get the default folders.
INSERT INTO "document_folders" ("project_id", "name", "updated_at")
SELECT p."id", f.name, CURRENT_TIMESTAMP
FROM "projects" p
CROSS JOIN unnest(ARRAY['Tender and intake', 'Contract and agreements', 'Drawings', 'BOQ and estimates', 'Approvals and permits', 'Correspondence', 'Site photos']) AS f(name);

-- The intake numbering series (Q7: verify the format with the company).
INSERT INTO "number_series" ("key", "pattern", "reset", "scope", "start_at", "updated_at") VALUES
  ('intake', 'INT/{FY}/{SEQ:4}', 'yearly', 'company', 1, CURRENT_TIMESTAMP);

-- BOQ: one current (approved) revision per project.
CREATE UNIQUE INDEX "boqs_one_approved_per_project" ON "boqs" ("project_id") WHERE "status" = 'APPROVED';
-- And at most one draft at a time, so everyone works on the same next revision.
CREATE UNIQUE INDEX "boqs_one_draft_per_project" ON "boqs" ("project_id") WHERE "status" = 'DRAFT';
ALTER TABLE "boqs"
  ADD CONSTRAINT "boqs_revision_check" CHECK ("revision" >= 0),
  ADD CONSTRAINT "boqs_approved_check" CHECK (("status" = 'DRAFT') = ("approved_at" IS NULL));

-- Only a draft changes. Approved -> superseded is the one move after approval; superseded is final.
CREATE FUNCTION "boqs_only_draft_changes"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'Only a draft BOQ can be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" = 'APPROVED' AND NOT (
       NEW."status" = 'SUPERSEDED' AND NEW."title" = OLD."title" AND NEW."note" IS NOT DISTINCT FROM OLD."note"
       AND NEW."revision" = OLD."revision" AND NEW."project_id" = OLD."project_id"
       AND NEW."approved_at" = OLD."approved_at") THEN
    RAISE EXCEPTION 'An approved BOQ cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'SUPERSEDED' THEN
    RAISE EXCEPTION 'A superseded BOQ cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'SUPERSEDED' THEN
    RAISE EXCEPTION 'A draft BOQ must be approved first' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "boqs_only_draft_changes"
  BEFORE UPDATE OR DELETE ON "boqs"
  FOR EACH ROW EXECUTE FUNCTION "boqs_only_draft_changes"();

ALTER TABLE "boq_items"
  ADD CONSTRAINT "boq_items_kind_check" CHECK ("kind" IN ('heading', 'item')),
  ADD CONSTRAINT "boq_items_shape_check" CHECK (
    ("kind" = 'heading' AND "level" BETWEEN 1 AND 3 AND "unit" IS NULL AND "quantity" IS NULL
       AND "rate_paise" IS NULL AND "amount_paise" IS NULL AND "cost_code_id" IS NULL)
    OR ("kind" = 'item' AND "level" IS NULL AND "unit" IS NOT NULL AND "quantity" IS NOT NULL)),
  ADD CONSTRAINT "boq_items_amount_check" CHECK (
    ("rate_paise" IS NULL) = ("amount_paise" IS NULL)
    AND ("quantity" IS NULL OR "quantity" >= 0)
    AND ("rate_paise" IS NULL OR "rate_paise" >= 0)
    AND ("amount_paise" IS NULL OR "amount_paise" >= 0)),
  ADD CONSTRAINT "boq_items_description_check" CHECK (length(btrim("description")) BETWEEN 1 AND 2000),
  ADD CONSTRAINT "boq_items_position_check" CHECK ("position" >= 1);

-- Lines of an approved or superseded BOQ never change.
CREATE FUNCTION "boq_items_only_in_draft"() RETURNS trigger AS $$
DECLARE
  s "boq_status";
BEGIN
  SELECT "status" INTO s FROM "boqs" WHERE "id" = COALESCE(NEW."boq_id", OLD."boq_id");
  IF s IS NOT NULL AND s <> 'DRAFT' THEN
    RAISE EXCEPTION 'Lines of an approved BOQ cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."boq_id" <> OLD."boq_id" THEN
    RAISE EXCEPTION 'A BOQ line cannot move to another BOQ' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "boq_items_only_in_draft"
  BEFORE INSERT OR UPDATE OR DELETE ON "boq_items"
  FOR EACH ROW EXECUTE FUNCTION "boq_items_only_in_draft"();
