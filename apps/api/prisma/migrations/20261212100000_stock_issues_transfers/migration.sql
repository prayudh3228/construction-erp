-- Phase 14: issue stock to work and transfer it between project locations.
CREATE TYPE "stock_issue_status" AS ENUM ('DRAFT','POSTED','CANCELLED');
CREATE TYPE "stock_transfer_status" AS ENUM ('DRAFT','POSTED','CANCELLED');

CREATE TABLE "stock_issues" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "project_id" UUID NOT NULL,
  "location_id" UUID NOT NULL, "number" TEXT NOT NULL, "issued_on" DATE NOT NULL,
  "issued_to" TEXT NOT NULL, "purpose" TEXT NOT NULL, "status" "stock_issue_status" NOT NULL DEFAULT 'DRAFT',
  "created_by_id" UUID NOT NULL, "created_by_name" TEXT NOT NULL, "posted_by_id" UUID, "posted_by_name" TEXT,
  "posted_at" TIMESTAMPTZ(3), "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "stock_issues_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stock_issues_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_issues_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "stock_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "stock_issues_number_key" ON "stock_issues"("number");
CREATE INDEX "stock_issues_project_id_issued_on_idx" ON "stock_issues"("project_id","issued_on");

CREATE TABLE "stock_issue_lines" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "issue_id" UUID NOT NULL,
  "purchase_order_line_id" UUID NOT NULL, "position" INTEGER NOT NULL,
  "description" TEXT NOT NULL, "unit" TEXT NOT NULL, "quantity" DECIMAL(15,3) NOT NULL,
  CONSTRAINT "stock_issue_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stock_issue_lines_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "stock_issues"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "stock_issue_lines_purchase_order_line_id_fkey" FOREIGN KEY ("purchase_order_line_id") REFERENCES "purchase_order_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_issue_lines_quantity_check" CHECK ("quantity" > 0)
);
CREATE UNIQUE INDEX "stock_issue_lines_issue_position_key" ON "stock_issue_lines"("issue_id","position");

CREATE TABLE "stock_transfers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "project_id" UUID NOT NULL,
  "source_location_id" UUID NOT NULL, "destination_location_id" UUID NOT NULL,
  "number" TEXT NOT NULL, "transferred_on" DATE NOT NULL, "reason" TEXT NOT NULL,
  "status" "stock_transfer_status" NOT NULL DEFAULT 'DRAFT', "created_by_id" UUID NOT NULL,
  "created_by_name" TEXT NOT NULL, "posted_by_id" UUID, "posted_by_name" TEXT,
  "posted_at" TIMESTAMPTZ(3), "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stock_transfers_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_transfers_source_location_id_fkey" FOREIGN KEY ("source_location_id") REFERENCES "stock_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_transfers_destination_location_id_fkey" FOREIGN KEY ("destination_location_id") REFERENCES "stock_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_transfers_distinct_locations_check" CHECK ("source_location_id" <> "destination_location_id")
);
CREATE UNIQUE INDEX "stock_transfers_number_key" ON "stock_transfers"("number");
CREATE INDEX "stock_transfers_project_id_transferred_on_idx" ON "stock_transfers"("project_id","transferred_on");

CREATE TABLE "stock_transfer_lines" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "transfer_id" UUID NOT NULL,
  "purchase_order_line_id" UUID NOT NULL, "position" INTEGER NOT NULL,
  "description" TEXT NOT NULL, "unit" TEXT NOT NULL, "quantity" DECIMAL(15,3) NOT NULL,
  CONSTRAINT "stock_transfer_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stock_transfer_lines_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "stock_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "stock_transfer_lines_purchase_order_line_id_fkey" FOREIGN KEY ("purchase_order_line_id") REFERENCES "purchase_order_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_transfer_lines_quantity_check" CHECK ("quantity" > 0)
);
CREATE UNIQUE INDEX "stock_transfer_lines_transfer_position_key" ON "stock_transfer_lines"("transfer_id","position");

ALTER TABLE "stock_ledger_entries" ADD COLUMN "issue_line_id" UUID,
  ADD COLUMN "transfer_line_id" UUID;
ALTER TABLE "stock_ledger_entries"
  ADD CONSTRAINT "stock_ledger_entries_issue_line_id_fkey" FOREIGN KEY ("issue_line_id") REFERENCES "stock_issue_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "stock_ledger_entries_transfer_line_id_fkey" FOREIGN KEY ("transfer_line_id") REFERENCES "stock_transfer_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "stock_ledger_source_check" CHECK (num_nonnulls("receipt_line_id","issue_line_id","transfer_line_id") = 1),
  ADD CONSTRAINT "stock_ledger_movement_sign_check" CHECK (
    ("movement_type" IN ('GOODS_RECEIPT','TRANSFER_IN') AND "quantity" > 0) OR
    ("movement_type" IN ('ISSUE','TRANSFER_OUT') AND "quantity" < 0)
  );
CREATE UNIQUE INDEX "stock_ledger_issue_line_id_key" ON "stock_ledger_entries"("issue_line_id");
CREATE UNIQUE INDEX "stock_ledger_transfer_line_type_key" ON "stock_ledger_entries"("transfer_line_id","movement_type");

CREATE FUNCTION "stock_movement_headers_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'DRAFT' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'posted stock documents are immutable'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "stock_issues_guard" BEFORE UPDATE ON "stock_issues" FOR EACH ROW EXECUTE FUNCTION "stock_movement_headers_guard"();
CREATE TRIGGER "stock_transfers_guard" BEFORE UPDATE ON "stock_transfers" FOR EACH ROW EXECUTE FUNCTION "stock_movement_headers_guard"();

CREATE FUNCTION "stock_issue_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE doc_status "stock_issue_status";
BEGIN
  SELECT "status" INTO doc_status FROM "stock_issues" WHERE "id" = COALESCE(NEW."issue_id",OLD."issue_id") FOR UPDATE;
  IF doc_status <> 'DRAFT' THEN RAISE EXCEPTION 'posted stock issue is immutable'; END IF;
  RETURN COALESCE(NEW,OLD);
END; $$;
CREATE TRIGGER "stock_issue_lines_guard" BEFORE INSERT OR UPDATE OR DELETE ON "stock_issue_lines" FOR EACH ROW EXECUTE FUNCTION "stock_issue_line_guard"();

CREATE FUNCTION "stock_transfer_line_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE doc_status "stock_transfer_status";
BEGIN
  SELECT "status" INTO doc_status FROM "stock_transfers" WHERE "id" = COALESCE(NEW."transfer_id",OLD."transfer_id") FOR UPDATE;
  IF doc_status <> 'DRAFT' THEN RAISE EXCEPTION 'posted stock transfer is immutable'; END IF;
  RETURN COALESCE(NEW,OLD);
END; $$;
CREATE TRIGGER "stock_transfer_lines_guard" BEFORE INSERT OR UPDATE OR DELETE ON "stock_transfer_lines" FOR EACH ROW EXECUTE FUNCTION "stock_transfer_line_guard"();

CREATE FUNCTION "stock_issue_project_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "stock_locations" l WHERE l."id"=NEW."location_id" AND l."project_id"=NEW."project_id") THEN RAISE EXCEPTION 'issue location must belong to its project'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "stock_issues_project_guard" BEFORE INSERT OR UPDATE OF "project_id","location_id" ON "stock_issues" FOR EACH ROW EXECUTE FUNCTION "stock_issue_project_guard"();

CREATE FUNCTION "stock_transfer_project_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "stock_locations" l WHERE l."id"=NEW."source_location_id" AND l."project_id"=NEW."project_id") OR
     NOT EXISTS (SELECT 1 FROM "stock_locations" l WHERE l."id"=NEW."destination_location_id" AND l."project_id"=NEW."project_id") THEN RAISE EXCEPTION 'transfer locations must belong to its project'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "stock_transfers_project_guard" BEFORE INSERT OR UPDATE OF "project_id","source_location_id","destination_location_id" ON "stock_transfers" FOR EACH ROW EXECUTE FUNCTION "stock_transfer_project_guard"();

CREATE FUNCTION "stock_issue_line_project_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "stock_issues" i JOIN "purchase_order_lines" l ON l."id"=NEW."purchase_order_line_id"
    JOIN "purchase_orders" p ON p."id"=l."po_id"
    WHERE i."id"=NEW."issue_id" AND p."project_id"=i."project_id"
  ) THEN RAISE EXCEPTION 'issue line PO item must belong to its project'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "stock_issue_line_project_guard" BEFORE INSERT OR UPDATE OF "issue_id","purchase_order_line_id" ON "stock_issue_lines" FOR EACH ROW EXECUTE FUNCTION "stock_issue_line_project_guard"();

CREATE FUNCTION "stock_transfer_line_project_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "stock_transfers" t JOIN "purchase_order_lines" l ON l."id"=NEW."purchase_order_line_id"
    JOIN "purchase_orders" p ON p."id"=l."po_id"
    WHERE t."id"=NEW."transfer_id" AND p."project_id"=t."project_id"
  ) THEN RAISE EXCEPTION 'transfer line PO item must belong to its project'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "stock_transfer_line_project_guard" BEFORE INSERT OR UPDATE OF "transfer_id","purchase_order_line_id" ON "stock_transfer_lines" FOR EACH ROW EXECUTE FUNCTION "stock_transfer_line_project_guard"();

CREATE OR REPLACE FUNCTION "stock_ledger_entry_matches_project"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "stock_locations" l WHERE l."id"=NEW."location_id" AND l."project_id"=NEW."project_id") OR
     (NEW."purchase_order_line_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "purchase_order_lines" l JOIN "purchase_orders" p ON p."id"=l."po_id" WHERE l."id"=NEW."purchase_order_line_id" AND p."project_id"=NEW."project_id")) THEN
    RAISE EXCEPTION 'stock ledger location and PO line must belong to its project';
  END IF;
  IF NEW."receipt_line_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "goods_receipt_lines" gl JOIN "goods_receipts" r ON r."id"=gl."receipt_id"
    WHERE gl."id"=NEW."receipt_line_id" AND gl."purchase_order_line_id"=NEW."purchase_order_line_id"
      AND r."project_id"=NEW."project_id" AND r."location_id"=NEW."location_id"
      AND NEW."movement_type"='GOODS_RECEIPT' AND NEW."quantity"=gl."accepted_qty"
  ) THEN RAISE EXCEPTION 'receipt ledger movement must match accepted receipt quantity'; END IF;
  IF NEW."issue_line_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "stock_issue_lines" il JOIN "stock_issues" i ON i."id"=il."issue_id"
    WHERE il."id"=NEW."issue_line_id" AND il."purchase_order_line_id"=NEW."purchase_order_line_id"
      AND i."project_id"=NEW."project_id" AND i."location_id"=NEW."location_id"
      AND NEW."movement_type"='ISSUE' AND NEW."quantity"=-il."quantity"
  ) THEN RAISE EXCEPTION 'issue ledger movement must match its issue line'; END IF;
  IF NEW."transfer_line_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "stock_transfer_lines" tl JOIN "stock_transfers" t ON t."id"=tl."transfer_id"
    WHERE tl."id"=NEW."transfer_line_id" AND tl."purchase_order_line_id"=NEW."purchase_order_line_id"
      AND t."project_id"=NEW."project_id"
      AND ((NEW."movement_type"='TRANSFER_OUT' AND NEW."location_id"=t."source_location_id" AND NEW."quantity"=-tl."quantity") OR
           (NEW."movement_type"='TRANSFER_IN' AND NEW."location_id"=t."destination_location_id" AND NEW."quantity"=tl."quantity"))
  ) THEN RAISE EXCEPTION 'transfer ledger movement must match its transfer line'; END IF;
  RETURN NEW;
END; $$;
