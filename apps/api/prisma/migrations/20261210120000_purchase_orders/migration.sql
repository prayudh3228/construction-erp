-- CreateEnum
CREATE TYPE "purchase_order_status" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'ISSUED', 'CLOSED', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "purchase_settings" ADD COLUMN     "po_due_soon_days" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "po_over_budget" TEXT NOT NULL DEFAULT 'top_approver',
ADD COLUMN     "po_terms" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "block_id" UUID,
    "vendor_id" UUID,
    "number" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "status" "purchase_order_status" NOT NULL DEFAULT 'DRAFT',
    "expected_delivery" DATE NOT NULL,
    "delivery_address" TEXT,
    "contact_name" TEXT,
    "contact_phone" TEXT,
    "payment_terms" TEXT,
    "terms" TEXT,
    "notes" TEXT,
    "supply_type" TEXT NOT NULL DEFAULT 'intra',
    "place_of_supply" TEXT,
    "taxable_paise" BIGINT NOT NULL DEFAULT 0,
    "cgst_paise" BIGINT NOT NULL DEFAULT 0,
    "sgst_paise" BIGINT NOT NULL DEFAULT 0,
    "igst_paise" BIGINT NOT NULL DEFAULT 0,
    "tax_paise" BIGINT NOT NULL DEFAULT 0,
    "total_paise" BIGINT NOT NULL DEFAULT 0,
    "po_date" DATE,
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
    "issued_on" DATE,
    "issued_method" TEXT,
    "issued_note" TEXT,
    "issued_by_name" TEXT,
    "acknowledged_on" DATE,
    "acknowledged_note" TEXT,
    "closed_by_id" UUID,
    "closed_by_name" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "po_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(15,3) NOT NULL,
    "rate_paise" BIGINT,
    "discount_bp" INTEGER NOT NULL DEFAULT 0,
    "gst_rate_bp" INTEGER,
    "taxable_paise" BIGINT,
    "cgst_paise" BIGINT,
    "sgst_paise" BIGINT,
    "igst_paise" BIGINT,
    "tax_paise" BIGINT,
    "total_paise" BIGINT,
    "cost_code_id" UUID,
    "indent_line_id" UUID,
    "rfq_award_id" UUID,
    "remarks" TEXT,

    CONSTRAINT "purchase_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_approvals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "po_id" UUID NOT NULL,
    "round" INTEGER NOT NULL,
    "step" INTEGER NOT NULL,
    "user_id" UUID NOT NULL,
    "user_name" TEXT NOT NULL,
    "role_key" TEXT NOT NULL,
    "role_name" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_order_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_revisions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "po_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "total_paise" BIGINT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_order_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gst_rate_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "effective_from" DATE NOT NULL,
    "rates_bp" INTEGER[],
    "note" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gst_rate_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_number_key" ON "purchase_orders"("number");

-- CreateIndex
CREATE INDEX "purchase_orders_project_id_status_idx" ON "purchase_orders"("project_id", "status");

-- CreateIndex
CREATE INDEX "purchase_orders_vendor_id_idx" ON "purchase_orders"("vendor_id");

-- CreateIndex
CREATE INDEX "purchase_orders_block_id_idx" ON "purchase_orders"("block_id");

-- CreateIndex
CREATE INDEX "purchase_order_lines_cost_code_id_idx" ON "purchase_order_lines"("cost_code_id");

-- CreateIndex
CREATE INDEX "purchase_order_lines_indent_line_id_idx" ON "purchase_order_lines"("indent_line_id");

-- CreateIndex
CREATE INDEX "purchase_order_lines_rfq_award_id_idx" ON "purchase_order_lines"("rfq_award_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_lines_po_id_position_key" ON "purchase_order_lines"("po_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_approvals_po_id_round_step_key" ON "purchase_order_approvals"("po_id", "round", "step");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_approvals_po_id_round_user_id_key" ON "purchase_order_approvals"("po_id", "round", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_revisions_po_id_revision_key" ON "purchase_order_revisions"("po_id", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "gst_rate_versions_effective_from_key" ON "gst_rate_versions"("effective_from");

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_block_id_fkey" FOREIGN KEY ("block_id") REFERENCES "project_blocks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_po_id_fkey" FOREIGN KEY ("po_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_cost_code_id_fkey" FOREIGN KEY ("cost_code_id") REFERENCES "cost_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_indent_line_id_fkey" FOREIGN KEY ("indent_line_id") REFERENCES "indent_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_rfq_award_id_fkey" FOREIGN KEY ("rfq_award_id") REFERENCES "rfq_awards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_approvals" ADD CONSTRAINT "purchase_order_approvals_po_id_fkey" FOREIGN KEY ("po_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_revisions" ADD CONSTRAINT "purchase_order_revisions_po_id_fkey" FOREIGN KEY ("po_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Rules the database keeps, whatever the application does.

ALTER TABLE "purchase_orders"
  ADD CONSTRAINT "purchase_orders_money_check" CHECK (
    "taxable_paise" >= 0 AND "cgst_paise" >= 0 AND "sgst_paise" >= 0 AND "igst_paise" >= 0
    AND "tax_paise" = "cgst_paise" + "sgst_paise" + "igst_paise"
    AND "total_paise" = "taxable_paise" + "tax_paise"),
  ADD CONSTRAINT "purchase_orders_round_check" CHECK ("round" >= 0 AND "revision" >= 0),
  ADD CONSTRAINT "purchase_orders_route_check" CHECK ("route_amount_paise" IS NULL OR "route_amount_paise" >= 0),
  ADD CONSTRAINT "purchase_orders_supply_check" CHECK ("supply_type" IN ('intra', 'inter')),
  ADD CONSTRAINT "purchase_orders_place_check" CHECK ("place_of_supply" IS NULL OR "place_of_supply" ~ '^[0-9]{2}$'),
  ADD CONSTRAINT "purchase_orders_method_check" CHECK ("issued_method" IS NULL OR "issued_method" IN ('email', 'whatsapp', 'hand', 'courier', 'other')),
  ADD CONSTRAINT "purchase_orders_text_check" CHECK (
    ("delivery_address" IS NULL OR length("delivery_address") <= 300)
    AND ("payment_terms" IS NULL OR length("payment_terms") <= 300)
    AND ("terms" IS NULL OR length("terms") <= 4000)
    AND ("notes" IS NULL OR length("notes") <= 2000)),
  ADD CONSTRAINT "purchase_orders_approved_check" CHECK ("status" NOT IN ('APPROVED', 'ISSUED', 'CLOSED') OR "approved_at" IS NOT NULL),
  ADD CONSTRAINT "purchase_orders_issued_check" CHECK ("status" NOT IN ('ISSUED', 'CLOSED') OR ("issued_on" IS NOT NULL AND "issued_method" IS NOT NULL)),
  ADD CONSTRAINT "purchase_orders_submitted_check" CHECK (
    "status" NOT IN ('SUBMITTED', 'APPROVED', 'ISSUED', 'CLOSED', 'REJECTED') OR (
      "number" IS NOT NULL AND "po_date" IS NOT NULL AND "submitted_at" IS NOT NULL
      AND "vendor_id" IS NOT NULL AND "approval_policy_id" IS NOT NULL
      AND "route_amount_paise" IS NOT NULL AND "over_budget" IS NOT NULL AND "budget_check" IS NOT NULL)),
  ADD CONSTRAINT "purchase_orders_closed_check" CHECK (
    "status" NOT IN ('REJECTED', 'CANCELLED', 'CLOSED') OR ("closed_at" IS NOT NULL AND "reason" IS NOT NULL)),
  ADD CONSTRAINT "purchase_orders_cancelled_numbered_check" CHECK ("status" <> 'CANCELLED' OR "number" IS NOT NULL);

-- Moves: draft -> submitted, or cancelled once numbered; submitted -> draft (withdrawn or
-- returned), approved or rejected; approved -> issued, cancelled or draft (a revision); issued
-- -> closed, cancelled or draft (a revision). Closed, rejected and cancelled are final. While
-- submitted, approved or issued the content holds still, except the delivery date and the
-- vendor's acknowledgement of an approved or sent order. The number never changes; the revision
-- only goes up by one, when an approved or sent order goes back to draft.
-- A party merge (erp.party_merge = 'on' for its transaction) may move the vendor of any order.
CREATE FUNCTION "purchase_orders_guard"() RETURNS trigger AS $$
DECLARE
  merging BOOLEAN := coalesce(current_setting('erp.party_merge', true), '') = 'on';
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' OR OLD."number" IS NOT NULL THEN
      RAISE EXCEPTION 'Only a draft purchase order never submitted can be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."number" IS NOT NULL OR NEW."revision" <> 0 THEN
      RAISE EXCEPTION 'A purchase order starts as an unnumbered draft' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW."project_id" <> OLD."project_id" THEN
      RAISE EXCEPTION 'A purchase order cannot move to another project' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."number" IS NOT NULL AND NEW."number" IS DISTINCT FROM OLD."number" THEN
      RAISE EXCEPTION 'A purchase order number never changes' USING ERRCODE = 'check_violation';
    END IF;
    IF merging AND NEW."vendor_id" IS DISTINCT FROM OLD."vendor_id" THEN
      IF NEW."status" <> OLD."status" OR NEW."total_paise" <> OLD."total_paise" THEN
        RAISE EXCEPTION 'A party merge only moves the vendor' USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END IF;
    IF OLD."status" IN ('REJECTED', 'CANCELLED', 'CLOSED') THEN
      RAISE EXCEPTION 'A closed, rejected or cancelled purchase order cannot change' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."revision" <> OLD."revision" AND NOT (
         NEW."revision" = OLD."revision" + 1 AND OLD."status" IN ('APPROVED', 'ISSUED') AND NEW."status" = 'DRAFT') THEN
      RAISE EXCEPTION 'A revision starts only from an approved or sent order' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'DRAFT' AND NEW."status" NOT IN ('DRAFT', 'SUBMITTED', 'CANCELLED') THEN
      RAISE EXCEPTION 'A draft purchase order must be submitted first' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'DRAFT' AND NEW."status" = 'SUBMITTED' AND NOT EXISTS (
         SELECT 1 FROM "purchase_order_lines" l WHERE l."po_id" = OLD."id") THEN
      RAISE EXCEPTION 'A purchase order needs at least one line to be submitted' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'SUBMITTED' AND NEW."status" NOT IN ('SUBMITTED', 'DRAFT', 'APPROVED', 'REJECTED') THEN
      RAISE EXCEPTION 'A submitted purchase order must be decided first' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'SUBMITTED' AND NEW."status" = 'APPROVED' AND NOT EXISTS (
         SELECT 1 FROM "purchase_order_approvals" a WHERE a."po_id" = OLD."id" AND a."round" = OLD."round") THEN
      RAISE EXCEPTION 'A purchase order is approved only through its approvals' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'APPROVED' AND NEW."status" NOT IN ('APPROVED', 'ISSUED', 'CANCELLED', 'DRAFT') THEN
      RAISE EXCEPTION 'An approved purchase order can be sent, revised or cancelled' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'ISSUED' AND NEW."status" NOT IN ('ISSUED', 'CLOSED', 'CANCELLED', 'DRAFT') THEN
      RAISE EXCEPTION 'A sent purchase order can be closed, revised or cancelled' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" IN ('SUBMITTED', 'APPROVED', 'ISSUED') AND NEW."status" <> 'DRAFT' AND (
         NEW."vendor_id" IS DISTINCT FROM OLD."vendor_id" OR NEW."block_id" IS DISTINCT FROM OLD."block_id"
         OR NEW."delivery_address" IS DISTINCT FROM OLD."delivery_address"
         OR NEW."contact_name" IS DISTINCT FROM OLD."contact_name"
         OR NEW."contact_phone" IS DISTINCT FROM OLD."contact_phone"
         OR NEW."payment_terms" IS DISTINCT FROM OLD."payment_terms"
         OR NEW."terms" IS DISTINCT FROM OLD."terms" OR NEW."notes" IS DISTINCT FROM OLD."notes"
         OR NEW."supply_type" <> OLD."supply_type" OR NEW."place_of_supply" IS DISTINCT FROM OLD."place_of_supply"
         OR NEW."taxable_paise" <> OLD."taxable_paise" OR NEW."tax_paise" <> OLD."tax_paise"
         OR NEW."cgst_paise" <> OLD."cgst_paise" OR NEW."sgst_paise" <> OLD."sgst_paise"
         OR NEW."igst_paise" <> OLD."igst_paise"
         OR NEW."total_paise" <> OLD."total_paise" OR NEW."round" <> OLD."round"
         OR NEW."po_date" IS DISTINCT FROM OLD."po_date"
         OR NEW."approval_policy_id" IS DISTINCT FROM OLD."approval_policy_id"
         OR NEW."route_amount_paise" IS DISTINCT FROM OLD."route_amount_paise"
         OR NEW."over_budget" IS DISTINCT FROM OLD."over_budget"
         OR NEW."budget_check" IS DISTINCT FROM OLD."budget_check"
         OR NEW."submitted_at" IS DISTINCT FROM OLD."submitted_at"
         OR (OLD."status" IN ('APPROVED', 'ISSUED') AND NEW."approved_at" IS DISTINCT FROM OLD."approved_at")
         OR (OLD."status" = 'SUBMITTED' AND NEW."expected_delivery" <> OLD."expected_delivery")
         OR (OLD."status" = 'ISSUED' AND (NEW."issued_on" IS DISTINCT FROM OLD."issued_on"
             OR NEW."issued_method" IS DISTINCT FROM OLD."issued_method"))) THEN
      RAISE EXCEPTION 'A submitted, approved or sent purchase order cannot change' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."block_id" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "project_blocks" b WHERE b."id" = NEW."block_id" AND b."project_id" = NEW."project_id") THEN
    RAISE EXCEPTION 'The block belongs to another project' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "purchase_orders_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "purchase_orders"
  FOR EACH ROW EXECUTE FUNCTION "purchase_orders_guard"();

ALTER TABLE "purchase_order_lines"
  ADD CONSTRAINT "purchase_order_lines_money_check" CHECK (
    "quantity" >= 0 AND "discount_bp" BETWEEN 0 AND 10000
    AND ("gst_rate_bp" IS NULL OR "gst_rate_bp" BETWEEN 0 AND 10000)
    AND ("rate_paise" IS NULL OR "rate_paise" >= 0)
    AND (("rate_paise" IS NULL OR "gst_rate_bp" IS NULL) = ("total_paise" IS NULL))
    AND ("total_paise" IS NULL OR (
      "taxable_paise" >= 0 AND "cgst_paise" >= 0 AND "sgst_paise" >= 0 AND "igst_paise" >= 0
      AND "tax_paise" = "cgst_paise" + "sgst_paise" + "igst_paise"
      AND "total_paise" = "taxable_paise" + "tax_paise"))),
  ADD CONSTRAINT "purchase_order_lines_description_check" CHECK (length(btrim("description")) BETWEEN 1 AND 2000),
  ADD CONSTRAINT "purchase_order_lines_unit_check" CHECK (length(btrim("unit")) BETWEEN 1 AND 20),
  ADD CONSTRAINT "purchase_order_lines_remarks_check" CHECK ("remarks" IS NULL OR length("remarks") <= 300),
  ADD CONSTRAINT "purchase_order_lines_position_check" CHECK ("position" >= 1);

-- Lines change only while the order is a draft; a line from an indent orders against an
-- approved indent of the same project.
CREATE FUNCTION "purchase_order_lines_guard"() RETURNS trigger AS $$
DECLARE
  s "purchase_order_status";
  p UUID;
BEGIN
  SELECT "status", "project_id" INTO s, p FROM "purchase_orders" WHERE "id" = COALESCE(NEW."po_id", OLD."po_id");
  IF s IS NOT NULL AND s <> 'DRAFT' THEN
    RAISE EXCEPTION 'Lines of a submitted, approved or closed purchase order cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."po_id" <> OLD."po_id" THEN
    RAISE EXCEPTION 'A purchase order line cannot move to another order' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP <> 'DELETE' AND NEW."indent_line_id" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "indent_lines" il JOIN "indents" i ON i."id" = il."indent_id"
       WHERE il."id" = NEW."indent_line_id" AND i."project_id" = p AND i."status" = 'APPROVED') THEN
    -- A revision keeps lines of an indent cancelled since; only new links need an approved one.
    IF TG_OP = 'INSERT' OR NEW."indent_line_id" IS DISTINCT FROM OLD."indent_line_id" THEN
      RAISE EXCEPTION 'A purchase order line orders only against an approved indent of its project' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- A line from an RFQ award (Phase 11) orders the awarded indent line, from an awarded RFQ of
  -- the same project; an award used by an order can no longer be revoked (foreign key).
  IF TG_OP <> 'DELETE' AND NEW."rfq_award_id" IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW."rfq_award_id" IS DISTINCT FROM OLD."rfq_award_id")
     AND NOT EXISTS (
       SELECT 1 FROM "rfq_awards" a
         JOIN "rfqs" r ON r."id" = a."rfq_id"
         JOIN "rfq_lines" rl ON rl."id" = a."rfq_line_id"
       WHERE a."id" = NEW."rfq_award_id" AND r."project_id" = p AND r."status" = 'AWARDED'
         AND rl."indent_line_id" IS NOT DISTINCT FROM NEW."indent_line_id") THEN
    RAISE EXCEPTION 'A purchase order line orders only from an award of an awarded RFQ of its project, for the awarded indent line' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "purchase_order_lines_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "purchase_order_lines"
  FOR EACH ROW EXECUTE FUNCTION "purchase_order_lines_guard"();

ALTER TABLE "purchase_order_approvals"
  ADD CONSTRAINT "purchase_order_approvals_step_check" CHECK ("step" >= 1 AND "round" >= 1);

-- Approvals are a record: given only while submitted, in the current round, never changed.
CREATE FUNCTION "purchase_order_approvals_guard"() RETURNS trigger AS $$
DECLARE
  s "purchase_order_status";
  r INTEGER;
BEGIN
  SELECT "status", "round" INTO s, r FROM "purchase_orders" WHERE "id" = COALESCE(NEW."po_id", OLD."po_id");
  IF TG_OP = 'INSERT' THEN
    IF s IS DISTINCT FROM 'SUBMITTED' THEN
      RAISE EXCEPTION 'Only a submitted purchase order can be approved' USING ERRCODE = 'check_violation';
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
CREATE TRIGGER "purchase_order_approvals_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "purchase_order_approvals"
  FOR EACH ROW EXECUTE FUNCTION "purchase_order_approvals_guard"();

-- Revision snapshots are append-only (they go only with their order, which is never deleted
-- once numbered).
ALTER TABLE "purchase_order_revisions"
  ADD CONSTRAINT "purchase_order_revisions_check" CHECK ("revision" >= 0 AND "total_paise" >= 0 AND length(btrim("reason")) >= 1);
CREATE FUNCTION "purchase_order_revisions_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A revision record cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM "purchase_orders" WHERE "id" = OLD."po_id") THEN
    RAISE EXCEPTION 'A revision record cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "purchase_order_revisions_guard"
  BEFORE UPDATE OR DELETE ON "purchase_order_revisions"
  FOR EACH ROW EXECUTE FUNCTION "purchase_order_revisions_guard"();

-- GST rate lists: rates are whole basis points between 0 and 10000, at least one, no repeats.
-- A list that has started is history: it cannot change or go (only future lists may be deleted,
-- which the API checks against today in India).
ALTER TABLE "gst_rate_versions"
  ALTER COLUMN "rates_bp" SET NOT NULL,
  ADD CONSTRAINT "gst_rate_versions_rates_check" CHECK (
    cardinality("rates_bp") BETWEEN 1 AND 20
    AND 0 <= ALL ("rates_bp") AND 10000 >= ALL ("rates_bp")
    AND array_position("rates_bp", NULL) IS NULL),
  ADD CONSTRAINT "gst_rate_versions_note_check" CHECK ("note" IS NULL OR length("note") <= 300);
CREATE FUNCTION "gst_rate_versions_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'A list of GST rates cannot change; add a new dated list' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."effective_from" <= (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'A list of GST rates in force or past cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "gst_rate_versions_guard"
  BEFORE UPDATE OR DELETE ON "gst_rate_versions"
  FOR EACH ROW EXECUTE FUNCTION "gst_rate_versions_guard"();

-- Starting GST list (rates from 22-09-2025: nil, 0.25%, 3%, 5%, 18%, 40%). DEMO DEFAULT: verify
-- with the company's CA before go-live.
INSERT INTO "gst_rate_versions" ("effective_from", "rates_bp", "note")
VALUES (DATE '2025-09-22', ARRAY[0, 25, 300, 500, 1800, 4000], 'Starting list (demo default): verify with the company''s CA before go-live.');

-- Purchase settings for orders (A137): over budget needs the top approver; due soon 3 days
-- before delivery; standard terms (demo wording, for the company to replace).
ALTER TABLE "purchase_settings"
  ADD CONSTRAINT "purchase_settings_po_over_budget_check" CHECK ("po_over_budget" IN ('top_approver', 'warn', 'block')),
  ADD CONSTRAINT "purchase_settings_po_due_soon_check" CHECK ("po_due_soon_days" BETWEEN 0 AND 60),
  ADD CONSTRAINT "purchase_settings_po_terms_check" CHECK (length("po_terms") <= 4000);
UPDATE "purchase_settings" SET "po_terms" = E'Material to be delivered at the site address above, between 9 am and 6 pm.\nQuote this PO number on every delivery challan and invoice.\nMaterial is subject to inspection at site; rejected material is returned at the vendor’s cost.\nInvoices must show our GSTIN and the HSN code of each item.'
WHERE "id" = 1 AND "po_terms" = '';
