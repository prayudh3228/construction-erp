CREATE TYPE "invoice_scan_status" AS ENUM ('CAPTURED','REVIEWED','CONVERTED');

CREATE TABLE "invoice_scan_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "language" TEXT NOT NULL DEFAULT 'eng',
  "updated_by_id" UUID, "updated_by_name" TEXT,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "invoice_scan_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "invoice_scan_settings_singleton_check" CHECK ("id" = 1),
  CONSTRAINT "invoice_scan_settings_language_check" CHECK ("language" IN ('eng','hin','guj','mar','ben','pan','tam','tel','kan','mal'))
);
INSERT INTO "invoice_scan_settings" ("id","language") VALUES (1,'eng');

CREATE TABLE "invoice_scans" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "project_id" UUID NOT NULL, "document_id" UUID NOT NULL, "source_version_no" INTEGER NOT NULL,
  "status" "invoice_scan_status" NOT NULL DEFAULT 'CAPTURED', "extracted_text" TEXT NOT NULL,
  "suggested_invoice_number" TEXT, "suggested_invoice_date" DATE, "suggested_total_paise" BIGINT,
  "review" JSONB, "bill_id" UUID, "created_by_id" UUID NOT NULL, "created_by_name" TEXT NOT NULL,
  "reviewed_by_id" UUID, "reviewed_by_name" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "invoice_scans_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "invoice_scans_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "invoice_scans_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "invoice_scans_source_version_fkey" FOREIGN KEY ("document_id","source_version_no") REFERENCES "document_versions"("document_id","version_no") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "invoice_scans_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "vendor_bills"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "invoice_scans_extracted_text_check" CHECK (length("extracted_text") <= 100000),
  CONSTRAINT "invoice_scans_suggested_total_check" CHECK ("suggested_total_paise" IS NULL OR "suggested_total_paise" >= 0),
  CONSTRAINT "invoice_scans_review_state_check" CHECK (("status" = 'CAPTURED' AND "review" IS NULL AND "bill_id" IS NULL) OR ("status" = 'REVIEWED' AND "review" IS NOT NULL AND "bill_id" IS NULL) OR ("status" = 'CONVERTED' AND "review" IS NOT NULL AND "bill_id" IS NOT NULL))
);
CREATE UNIQUE INDEX "invoice_scans_document_source_version_key" ON "invoice_scans"("document_id","source_version_no");
CREATE UNIQUE INDEX "invoice_scans_bill_id_key" ON "invoice_scans"("bill_id");
CREATE INDEX "invoice_scans_project_status_created_idx" ON "invoice_scans"("project_id","status","created_at");

CREATE FUNCTION "invoice_scan_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE document_project UUID; bill_project UUID;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."status" = 'CONVERTED' THEN RAISE EXCEPTION 'Converted invoice scans are immutable'; END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" <> 'CAPTURED' AND NEW."extracted_text" IS DISTINCT FROM OLD."extracted_text" THEN RAISE EXCEPTION 'Reviewed invoice text is locked'; END IF;
  SELECT "project_id" INTO document_project FROM "documents" WHERE "id" = NEW."document_id" AND "deleted_at" IS NULL;
  IF document_project IS DISTINCT FROM NEW."project_id" THEN RAISE EXCEPTION 'Invoice scan document must belong to the same live project'; END IF;
  IF NEW."bill_id" IS NOT NULL THEN
    SELECT "project_id" INTO bill_project FROM "vendor_bills" WHERE "id" = NEW."bill_id";
    IF bill_project IS DISTINCT FROM NEW."project_id" THEN RAISE EXCEPTION 'Invoice scan bill must belong to the same project'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "invoice_scans_guard" BEFORE INSERT OR UPDATE ON "invoice_scans" FOR EACH ROW EXECUTE FUNCTION "invoice_scan_guard"();

