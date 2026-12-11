-- Phase 13: project stock locations, vendor goods receipts, and an immutable quantity ledger.
CREATE TYPE "goods_receipt_status" AS ENUM ('DRAFT', 'POSTED', 'CANCELLED');

-- Q14: Admin can choose whether PO budgets include GST; the demo default includes it for
-- Development projects, where input credit is commonly blocked.
ALTER TABLE "purchase_settings" ADD COLUMN "po_gst_in_budget" TEXT NOT NULL DEFAULT 'by_project_type';
ALTER TABLE "purchase_settings" ADD CONSTRAINT "purchase_settings_po_gst_in_budget_check"
  CHECK ("po_gst_in_budget" IN ('by_project_type', 'always', 'never'));

CREATE TABLE "stock_locations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "block_id" UUID,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "stock_locations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stock_locations_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_locations_block_id_fkey" FOREIGN KEY ("block_id") REFERENCES "project_blocks"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "stock_locations_project_id_code_key" ON "stock_locations"("project_id", "code");
CREATE INDEX "stock_locations_project_id_active_idx" ON "stock_locations"("project_id", "active");

CREATE FUNCTION "stock_locations_block_fits_project"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."block_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "project_blocks" b WHERE b."id" = NEW."block_id" AND b."project_id" = NEW."project_id") THEN
    RAISE EXCEPTION 'stock location block must belong to its project';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "stock_locations_block_fits_project" BEFORE INSERT OR UPDATE OF "project_id", "block_id" ON "stock_locations" FOR EACH ROW EXECUTE FUNCTION "stock_locations_block_fits_project"();

CREATE TABLE "goods_receipts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "location_id" UUID NOT NULL,
  "purchase_order_id" UUID NOT NULL,
  "number" TEXT NOT NULL,
  "delivery_note" TEXT,
  "received_on" DATE NOT NULL,
  "status" "goods_receipt_status" NOT NULL DEFAULT 'DRAFT',
  "notes" TEXT,
  "created_by_id" UUID NOT NULL,
  "created_by_name" TEXT NOT NULL,
  "posted_by_id" UUID,
  "posted_by_name" TEXT,
  "posted_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "goods_receipts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "goods_receipts_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "goods_receipts_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "stock_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "goods_receipts_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "goods_receipts_number_key" ON "goods_receipts"("number");
CREATE INDEX "goods_receipts_project_id_received_on_idx" ON "goods_receipts"("project_id", "received_on");
CREATE INDEX "goods_receipts_purchase_order_id_status_idx" ON "goods_receipts"("purchase_order_id", "status");

CREATE FUNCTION "goods_receipts_match_project"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "purchase_orders" p WHERE p."id" = NEW."purchase_order_id" AND p."project_id" = NEW."project_id") OR
     NOT EXISTS (SELECT 1 FROM "stock_locations" l WHERE l."id" = NEW."location_id" AND l."project_id" = NEW."project_id") THEN
    RAISE EXCEPTION 'goods receipt PO and location must belong to its project';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "goods_receipts_match_project" BEFORE INSERT OR UPDATE OF "project_id", "location_id", "purchase_order_id" ON "goods_receipts" FOR EACH ROW EXECUTE FUNCTION "goods_receipts_match_project"();

CREATE TABLE "goods_receipt_lines" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "receipt_id" UUID NOT NULL,
  "purchase_order_line_id" UUID NOT NULL,
  "position" INTEGER NOT NULL,
  "description" TEXT NOT NULL,
  "unit" TEXT NOT NULL,
  "received_qty" DECIMAL(15,3) NOT NULL,
  "accepted_qty" DECIMAL(15,3) NOT NULL,
  "rejected_qty" DECIMAL(15,3) NOT NULL,
  "rejection_note" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "goods_receipt_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "goods_receipt_lines_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "goods_receipts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "goods_receipt_lines_purchase_order_line_id_fkey" FOREIGN KEY ("purchase_order_line_id") REFERENCES "purchase_order_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "goods_receipt_lines_qty_check" CHECK ("received_qty" > 0 AND "accepted_qty" >= 0 AND "rejected_qty" >= 0 AND "received_qty" = "accepted_qty" + "rejected_qty"),
  CONSTRAINT "goods_receipt_lines_reject_note_check" CHECK ("rejected_qty" = 0 OR length(trim("rejection_note")) > 0)
);
CREATE UNIQUE INDEX "goods_receipt_lines_receipt_id_position_key" ON "goods_receipt_lines"("receipt_id", "position");
CREATE INDEX "goods_receipt_lines_purchase_order_line_id_idx" ON "goods_receipt_lines"("purchase_order_line_id");

CREATE FUNCTION "goods_receipt_lines_match_order"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "goods_receipts" r JOIN "purchase_order_lines" l ON l."po_id" = r."purchase_order_id"
    WHERE r."id" = NEW."receipt_id" AND l."id" = NEW."purchase_order_line_id"
  ) THEN RAISE EXCEPTION 'receipt line must reference a line on its purchase order'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "goods_receipt_lines_match_order" BEFORE INSERT OR UPDATE OF "receipt_id", "purchase_order_line_id" ON "goods_receipt_lines" FOR EACH ROW EXECUTE FUNCTION "goods_receipt_lines_match_order"();

CREATE TABLE "stock_ledger_entries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "location_id" UUID NOT NULL,
  "purchase_order_line_id" UUID,
  "receipt_line_id" UUID,
  "movement_type" TEXT NOT NULL,
  "quantity" DECIMAL(15,3) NOT NULL,
  "unit_cost_paise" BIGINT,
  "reference_number" TEXT NOT NULL,
  "occurred_at" TIMESTAMPTZ(3) NOT NULL,
  "created_by_id" UUID NOT NULL,
  "created_by_name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "stock_ledger_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stock_ledger_entries_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_ledger_entries_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "stock_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_ledger_entries_purchase_order_line_id_fkey" FOREIGN KEY ("purchase_order_line_id") REFERENCES "purchase_order_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_ledger_entries_receipt_line_id_fkey" FOREIGN KEY ("receipt_line_id") REFERENCES "goods_receipt_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "stock_ledger_entries_nonzero_qty_check" CHECK ("quantity" <> 0),
  CONSTRAINT "stock_ledger_entries_cost_check" CHECK ("unit_cost_paise" IS NULL OR "unit_cost_paise" >= 0)
);
CREATE UNIQUE INDEX "stock_ledger_entries_receipt_line_id_key" ON "stock_ledger_entries"("receipt_line_id");
CREATE INDEX "stock_ledger_entries_project_id_location_id_occurred_at_idx" ON "stock_ledger_entries"("project_id", "location_id", "occurred_at");
CREATE INDEX "stock_ledger_entries_purchase_order_line_id_idx" ON "stock_ledger_entries"("purchase_order_line_id");

CREATE FUNCTION "stock_ledger_entry_matches_project"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "stock_locations" l WHERE l."id" = NEW."location_id" AND l."project_id" = NEW."project_id") OR
     (NEW."purchase_order_line_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "purchase_order_lines" l JOIN "purchase_orders" p ON p."id" = l."po_id" WHERE l."id" = NEW."purchase_order_line_id" AND p."project_id" = NEW."project_id")) THEN
    RAISE EXCEPTION 'stock ledger location and PO line must belong to its project';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "stock_ledger_entry_matches_project" BEFORE INSERT OR UPDATE ON "stock_ledger_entries" FOR EACH ROW EXECUTE FUNCTION "stock_ledger_entry_matches_project"();

-- Quantities in the ledger are immutable; corrections must be compensating movements.
CREATE FUNCTION "stock_ledger_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'stock_ledger_entries is append-only; % is not allowed', TG_OP USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER "stock_ledger_entries_no_update_delete" BEFORE UPDATE OR DELETE ON "stock_ledger_entries" FOR EACH ROW EXECUTE FUNCTION "stock_ledger_append_only"();
CREATE TRIGGER "stock_ledger_entries_no_truncate" BEFORE TRUNCATE ON "stock_ledger_entries" FOR EACH STATEMENT EXECUTE FUNCTION "stock_ledger_append_only"();

CREATE FUNCTION "goods_receipts_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'DRAFT' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'goods receipt is locked after posting';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "goods_receipts_guard" BEFORE UPDATE ON "goods_receipts" FOR EACH ROW EXECUTE FUNCTION "goods_receipts_guard"();

CREATE FUNCTION "goods_receipt_lines_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE receipt_status "goods_receipt_status";
BEGIN
  SELECT "status" INTO receipt_status FROM "goods_receipts" WHERE "id" = COALESCE(NEW."receipt_id", OLD."receipt_id") FOR UPDATE;
  IF receipt_status <> 'DRAFT' THEN RAISE EXCEPTION 'goods receipt lines are locked after posting'; END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
CREATE TRIGGER "goods_receipt_lines_guard" BEFORE INSERT OR UPDATE OR DELETE ON "goods_receipt_lines" FOR EACH ROW EXECUTE FUNCTION "goods_receipt_lines_guard"();
