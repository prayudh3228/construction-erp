-- CreateEnum
CREATE TYPE "rfq_status" AS ENUM ('DRAFT', 'SENT', 'AWARDED', 'CANCELLED');

-- AlterTable
ALTER TABLE "purchase_settings" ADD COLUMN     "rfq_gst_in_landed_cost" TEXT NOT NULL DEFAULT 'by_project_type',
ADD COLUMN     "rfq_min_quotes" INTEGER NOT NULL DEFAULT 3;

-- CreateTable
CREATE TABLE "rfqs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "number" TEXT,
    "title" TEXT NOT NULL,
    "status" "rfq_status" NOT NULL DEFAULT 'DRAFT',
    "due_date" DATE NOT NULL,
    "terms" TEXT,
    "rfq_date" DATE,
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "sent_by_id" UUID,
    "sent_by_name" TEXT,
    "sent_at" TIMESTAMPTZ(3),
    "awarded_by_id" UUID,
    "awarded_by_name" TEXT,
    "awarded_at" TIMESTAMPTZ(3),
    "award_note" TEXT,
    "award_gst_counts" BOOLEAN,
    "closed_by_id" UUID,
    "closed_by_name" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rfqs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rfq_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "rfq_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "indent_line_id" UUID NOT NULL,

    CONSTRAINT "rfq_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rfq_vendors" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "rfq_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rfq_vendors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "rfq_id" UUID NOT NULL,
    "rfq_vendor_id" UUID NOT NULL,
    "vendor_ref" TEXT,
    "quote_date" DATE NOT NULL,
    "valid_until" DATE NOT NULL,
    "freight_paise" BIGINT NOT NULL DEFAULT 0,
    "other_charges_paise" BIGINT NOT NULL DEFAULT 0,
    "delivery_days" INTEGER,
    "payment_terms" TEXT,
    "remarks" TEXT,
    "entered_by_id" UUID,
    "entered_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "quotations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotation_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "quotation_id" UUID NOT NULL,
    "rfq_line_id" UUID NOT NULL,
    "rate_paise" BIGINT NOT NULL,
    "discount_bp" INTEGER NOT NULL DEFAULT 0,
    "gst_rate_bp" INTEGER NOT NULL,

    CONSTRAINT "quotation_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rfq_awards" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "rfq_id" UUID NOT NULL,
    "rfq_line_id" UUID NOT NULL,
    "quotation_id" UUID NOT NULL,
    "quotation_line_id" UUID NOT NULL,
    "quantity" DECIMAL(15,3) NOT NULL,
    "rate_paise" BIGINT NOT NULL,
    "discount_bp" INTEGER NOT NULL,
    "gst_rate_bp" INTEGER NOT NULL,
    "net_paise" BIGINT NOT NULL,
    "charges_share_paise" BIGINT NOT NULL,
    "gst_paise" BIGINT NOT NULL,
    "landed_paise" BIGINT NOT NULL,
    "lowest" BOOLEAN NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rfq_awards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rfqs_number_key" ON "rfqs"("number");

-- CreateIndex
CREATE INDEX "rfqs_project_id_status_idx" ON "rfqs"("project_id", "status");

-- CreateIndex
CREATE INDEX "rfq_lines_indent_line_id_idx" ON "rfq_lines"("indent_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "rfq_lines_rfq_id_position_key" ON "rfq_lines"("rfq_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "rfq_lines_rfq_id_indent_line_id_key" ON "rfq_lines"("rfq_id", "indent_line_id");

-- CreateIndex
CREATE INDEX "rfq_vendors_party_id_idx" ON "rfq_vendors"("party_id");

-- CreateIndex
CREATE UNIQUE INDEX "rfq_vendors_rfq_id_party_id_key" ON "rfq_vendors"("rfq_id", "party_id");

-- CreateIndex
CREATE UNIQUE INDEX "quotations_rfq_vendor_id_key" ON "quotations"("rfq_vendor_id");

-- CreateIndex
CREATE INDEX "quotations_rfq_id_idx" ON "quotations"("rfq_id");

-- CreateIndex
CREATE INDEX "quotation_lines_rfq_line_id_idx" ON "quotation_lines"("rfq_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "quotation_lines_quotation_id_rfq_line_id_key" ON "quotation_lines"("quotation_id", "rfq_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "rfq_awards_rfq_line_id_key" ON "rfq_awards"("rfq_line_id");

-- CreateIndex
CREATE INDEX "rfq_awards_rfq_id_idx" ON "rfq_awards"("rfq_id");

-- CreateIndex
CREATE INDEX "rfq_awards_quotation_id_idx" ON "rfq_awards"("quotation_id");

-- CreateIndex
CREATE INDEX "rfq_awards_quotation_line_id_idx" ON "rfq_awards"("quotation_line_id");

-- AddForeignKey
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_lines" ADD CONSTRAINT "rfq_lines_rfq_id_fkey" FOREIGN KEY ("rfq_id") REFERENCES "rfqs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_lines" ADD CONSTRAINT "rfq_lines_indent_line_id_fkey" FOREIGN KEY ("indent_line_id") REFERENCES "indent_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_vendors" ADD CONSTRAINT "rfq_vendors_rfq_id_fkey" FOREIGN KEY ("rfq_id") REFERENCES "rfqs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_vendors" ADD CONSTRAINT "rfq_vendors_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_rfq_id_fkey" FOREIGN KEY ("rfq_id") REFERENCES "rfqs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_rfq_vendor_id_fkey" FOREIGN KEY ("rfq_vendor_id") REFERENCES "rfq_vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_rfq_line_id_fkey" FOREIGN KEY ("rfq_line_id") REFERENCES "rfq_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_awards" ADD CONSTRAINT "rfq_awards_rfq_id_fkey" FOREIGN KEY ("rfq_id") REFERENCES "rfqs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_awards" ADD CONSTRAINT "rfq_awards_rfq_line_id_fkey" FOREIGN KEY ("rfq_line_id") REFERENCES "rfq_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_awards" ADD CONSTRAINT "rfq_awards_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "quotations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_awards" ADD CONSTRAINT "rfq_awards_quotation_line_id_fkey" FOREIGN KEY ("quotation_line_id") REFERENCES "quotation_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------------
-- Rules the database keeps, whatever the application does (Phase 11).

ALTER TABLE "purchase_settings"
  ADD CONSTRAINT "purchase_settings_rfq_gst_check" CHECK ("rfq_gst_in_landed_cost" IN ('by_project_type', 'always', 'never')),
  ADD CONSTRAINT "purchase_settings_rfq_min_quotes_check" CHECK ("rfq_min_quotes" BETWEEN 1 AND 10);

ALTER TABLE "rfqs"
  ADD CONSTRAINT "rfqs_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 200),
  ADD CONSTRAINT "rfqs_terms_check" CHECK ("terms" IS NULL OR length("terms") <= 2000),
  ADD CONSTRAINT "rfqs_sent_check" CHECK (
    "status" = 'DRAFT' OR (
      "number" IS NOT NULL AND "rfq_date" IS NOT NULL AND "sent_at" IS NOT NULL)),
  ADD CONSTRAINT "rfqs_awarded_check" CHECK (
    "status" <> 'AWARDED' OR ("awarded_at" IS NOT NULL AND "award_gst_counts" IS NOT NULL)),
  ADD CONSTRAINT "rfqs_cancelled_check" CHECK (
    "status" <> 'CANCELLED' OR ("closed_at" IS NOT NULL AND "reason" IS NOT NULL));

-- Moves: draft -> sent (needs lines and vendors); sent -> awarded (through award rows) or
-- cancelled; awarded -> sent (award revoked, its rows gone). Cancelled is final; a draft is
-- deleted, never cancelled. The number, once given, never changes. An awarded RFQ holds still.
CREATE FUNCTION "rfqs_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' OR OLD."number" IS NOT NULL THEN
      RAISE EXCEPTION 'Only a draft RFQ never sent can be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'DRAFT' OR NEW."number" IS NOT NULL THEN
      RAISE EXCEPTION 'An RFQ starts as an unnumbered draft' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."project_id" <> OLD."project_id" THEN
    RAISE EXCEPTION 'An RFQ cannot move to another project' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."number" IS NOT NULL AND NEW."number" IS DISTINCT FROM OLD."number" THEN
    RAISE EXCEPTION 'An RFQ number never changes' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'CANCELLED' THEN
    RAISE EXCEPTION 'A cancelled RFQ cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" NOT IN ('DRAFT', 'SENT') THEN
    RAISE EXCEPTION 'A draft RFQ must be sent first' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'SENT' AND (
       NOT EXISTS (SELECT 1 FROM "rfq_lines" l WHERE l."rfq_id" = OLD."id")
       OR NOT EXISTS (SELECT 1 FROM "rfq_vendors" v WHERE v."rfq_id" = OLD."id")) THEN
    RAISE EXCEPTION 'An RFQ needs lines and vendors to be sent' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'SENT' AND NEW."status" NOT IN ('SENT', 'AWARDED', 'CANCELLED') THEN
    RAISE EXCEPTION 'An RFQ out for quotes is awarded or cancelled' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'SENT' AND NEW."status" = 'AWARDED' AND NOT EXISTS (
       SELECT 1 FROM "rfq_awards" a WHERE a."rfq_id" = OLD."id") THEN
    RAISE EXCEPTION 'An RFQ is awarded only through its award lines' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'AWARDED' AND NEW."status" NOT IN ('AWARDED', 'SENT') THEN
    RAISE EXCEPTION 'An awarded RFQ can only have its award revoked' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'AWARDED' AND NEW."status" = 'SENT' AND EXISTS (
       SELECT 1 FROM "rfq_awards" a WHERE a."rfq_id" = OLD."id") THEN
    RAISE EXCEPTION 'Remove the award lines before revoking an award' USING ERRCODE = 'check_violation';
  END IF;
  -- Lines left unawarded were freed; refuse going back to "out for quotes" if one is now on
  -- another live RFQ (or awarded there).
  IF OLD."status" = 'AWARDED' AND NEW."status" = 'SENT' AND EXISTS (
       SELECT 1 FROM "rfq_lines" mine
       JOIN "rfq_lines" l ON l."indent_line_id" = mine."indent_line_id" AND l."rfq_id" <> OLD."id"
       JOIN "rfqs" r ON r."id" = l."rfq_id"
       WHERE mine."rfq_id" = OLD."id"
         AND (r."status" IN ('DRAFT', 'SENT')
              OR (r."status" = 'AWARDED' AND EXISTS (SELECT 1 FROM "rfq_awards" a WHERE a."rfq_line_id" = l."id")))) THEN
    RAISE EXCEPTION 'A line of this RFQ is now on another RFQ' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'AWARDED' AND NEW."status" = 'AWARDED' AND (
       NEW."title" <> OLD."title" OR NEW."due_date" <> OLD."due_date"
       OR NEW."terms" IS DISTINCT FROM OLD."terms"
       OR NEW."awarded_at" IS DISTINCT FROM OLD."awarded_at"
       OR NEW."award_note" IS DISTINCT FROM OLD."award_note"
       OR NEW."award_gst_counts" IS DISTINCT FROM OLD."award_gst_counts") THEN
    RAISE EXCEPTION 'An awarded RFQ cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'DRAFT' AND (
       NEW."rfq_date" IS DISTINCT FROM OLD."rfq_date" OR NEW."sent_at" IS DISTINCT FROM OLD."sent_at") THEN
    RAISE EXCEPTION 'The day an RFQ was sent never changes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "rfqs_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "rfqs"
  FOR EACH ROW EXECUTE FUNCTION "rfqs_guard"();

ALTER TABLE "rfq_lines" ADD CONSTRAINT "rfq_lines_position_check" CHECK ("position" >= 1);

-- Lines change only while the RFQ is a draft. A line is an APPROVED indent line of the same
-- project, and no indent line is on two live RFQs (draft, out for quotes, or awarded for it).
CREATE FUNCTION "rfq_lines_guard"() RETURNS trigger AS $$
DECLARE
  s "rfq_status";
  p UUID;
BEGIN
  SELECT "status", "project_id" INTO s, p FROM "rfqs" WHERE "id" = COALESCE(NEW."rfq_id", OLD."rfq_id");
  IF s IS NOT NULL AND s <> 'DRAFT' THEN
    RAISE EXCEPTION 'Lines of an RFQ already sent cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW."rfq_id" <> OLD."rfq_id" OR NEW."indent_line_id" <> OLD."indent_line_id") THEN
    RAISE EXCEPTION 'An RFQ line cannot move' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM "indent_lines" il JOIN "indents" i ON i."id" = il."indent_id"
       WHERE il."id" = NEW."indent_line_id" AND i."project_id" = p AND i."status" = 'APPROVED') THEN
    RAISE EXCEPTION 'An RFQ line must be an approved indent line of the same project' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (
       SELECT 1 FROM "rfq_lines" l JOIN "rfqs" r ON r."id" = l."rfq_id"
       WHERE l."indent_line_id" = NEW."indent_line_id" AND l."id" <> NEW."id"
         AND (r."status" IN ('DRAFT', 'SENT')
              OR (r."status" = 'AWARDED' AND EXISTS (SELECT 1 FROM "rfq_awards" a WHERE a."rfq_line_id" = l."id")))) THEN
    RAISE EXCEPTION 'This indent line is already on another RFQ' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "rfq_lines_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "rfq_lines"
  FOR EACH ROW EXECUTE FUNCTION "rfq_lines_guard"();

-- Vendors are invited while a draft or out for quotes, and only the party can change (a party
-- merge points them at the party that stays).
CREATE FUNCTION "rfq_vendors_guard"() RETURNS trigger AS $$
DECLARE
  s "rfq_status";
BEGIN
  SELECT "status" INTO s FROM "rfqs" WHERE "id" = COALESCE(NEW."rfq_id", OLD."rfq_id");
  IF TG_OP = 'UPDATE' THEN
    IF NEW."rfq_id" <> OLD."rfq_id" THEN
      RAISE EXCEPTION 'An invited vendor cannot move to another RFQ' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF s IS NOT NULL AND s NOT IN ('DRAFT', 'SENT') THEN
    RAISE EXCEPTION 'Vendors of an awarded or cancelled RFQ cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "rfq_vendors_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "rfq_vendors"
  FOR EACH ROW EXECUTE FUNCTION "rfq_vendors_guard"();

ALTER TABLE "quotations"
  ADD CONSTRAINT "quotations_amounts_check" CHECK ("freight_paise" >= 0 AND "other_charges_paise" >= 0),
  ADD CONSTRAINT "quotations_validity_check" CHECK ("valid_until" >= "quote_date"),
  ADD CONSTRAINT "quotations_delivery_check" CHECK ("delivery_days" IS NULL OR "delivery_days" BETWEEN 0 AND 365),
  ADD CONSTRAINT "quotations_text_check" CHECK (
    ("vendor_ref" IS NULL OR length("vendor_ref") <= 60)
    AND ("payment_terms" IS NULL OR length("payment_terms") <= 500)
    AND ("remarks" IS NULL OR length("remarks") <= 500));

ALTER TABLE "quotation_lines"
  ADD CONSTRAINT "quotation_lines_rate_check" CHECK ("rate_paise" > 0),
  ADD CONSTRAINT "quotation_lines_bp_check" CHECK ("discount_bp" BETWEEN 0 AND 10000 AND "gst_rate_bp" BETWEEN 0 AND 10000);

-- Quotes are entered, changed and removed only while the RFQ is out for quotes; a quote line
-- prices a line of the same RFQ.
CREATE FUNCTION "quotations_only_while_sent"() RETURNS trigger AS $$
DECLARE
  s "rfq_status";
BEGIN
  SELECT "status" INTO s FROM "rfqs" WHERE "id" = COALESCE(NEW."rfq_id", OLD."rfq_id");
  IF s IS NOT NULL AND s <> 'SENT' THEN
    RAISE EXCEPTION 'Quotes change only while the RFQ is out for quotes' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF TG_OP = 'UPDATE' AND (NEW."rfq_id" <> OLD."rfq_id" OR NEW."rfq_vendor_id" <> OLD."rfq_vendor_id") THEN
      RAISE EXCEPTION 'A quote cannot move' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "rfq_vendors" v WHERE v."id" = NEW."rfq_vendor_id" AND v."rfq_id" = NEW."rfq_id") THEN
      RAISE EXCEPTION 'A quote comes from a vendor invited to the same RFQ' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "quotations_only_while_sent"
  BEFORE INSERT OR UPDATE OR DELETE ON "quotations"
  FOR EACH ROW EXECUTE FUNCTION "quotations_only_while_sent"();

CREATE FUNCTION "quotation_lines_only_while_sent"() RETURNS trigger AS $$
DECLARE
  s "rfq_status";
  r UUID;
BEGIN
  SELECT q."rfq_id", f."status" INTO r, s FROM "quotations" q JOIN "rfqs" f ON f."id" = q."rfq_id"
  WHERE q."id" = COALESCE(NEW."quotation_id", OLD."quotation_id");
  IF s IS NOT NULL AND s <> 'SENT' THEN
    RAISE EXCEPTION 'Quotes change only while the RFQ is out for quotes' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP <> 'DELETE' AND NOT EXISTS (
       SELECT 1 FROM "rfq_lines" l WHERE l."id" = NEW."rfq_line_id" AND l."rfq_id" = r) THEN
    RAISE EXCEPTION 'A quote line prices a line of the same RFQ' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "quotation_lines_only_while_sent"
  BEFORE INSERT OR UPDATE OR DELETE ON "quotation_lines"
  FOR EACH ROW EXECUTE FUNCTION "quotation_lines_only_while_sent"();

ALTER TABLE "rfq_awards"
  ADD CONSTRAINT "rfq_awards_amounts_check" CHECK (
    "quantity" > 0 AND "rate_paise" > 0 AND "net_paise" >= 0 AND "charges_share_paise" >= 0
    AND "gst_paise" >= 0 AND "landed_paise" >= 0
    AND "discount_bp" BETWEEN 0 AND 10000 AND "gst_rate_bp" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "rfq_awards_reason_check" CHECK ("lowest" OR length(btrim(coalesce("reason", ''))) > 0);

-- Award lines are written while the RFQ is out for quotes (in the same step that awards it),
-- never changed, and removed only when an award is revoked. Each matches its quote and line.
CREATE FUNCTION "rfq_awards_guard"() RETURNS trigger AS $$
DECLARE
  s "rfq_status";
BEGIN
  SELECT "status" INTO s FROM "rfqs" WHERE "id" = COALESCE(NEW."rfq_id", OLD."rfq_id");
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'An award line cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF s IS NOT NULL AND s <> 'AWARDED' THEN
      RAISE EXCEPTION 'Award lines go only when the award is revoked' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF s IS DISTINCT FROM 'SENT' THEN
    RAISE EXCEPTION 'Only an RFQ out for quotes can be awarded' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM "quotation_lines" ql JOIN "quotations" q ON q."id" = ql."quotation_id"
       JOIN "rfq_lines" l ON l."id" = ql."rfq_line_id"
       WHERE ql."id" = NEW."quotation_line_id" AND q."id" = NEW."quotation_id"
         AND q."rfq_id" = NEW."rfq_id" AND l."id" = NEW."rfq_line_id") THEN
    RAISE EXCEPTION 'An award line must match its quote and RFQ line' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "rfq_awards_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "rfq_awards"
  FOR EACH ROW EXECUTE FUNCTION "rfq_awards_guard"();

-- An indent whose lines are on a live RFQ cannot be cancelled (cancel the RFQ, or revoke its
-- award, first).
CREATE FUNCTION "indents_rfq_guard"() RETURNS trigger AS $$
BEGIN
  IF NEW."status" = 'CANCELLED' AND OLD."status" <> 'CANCELLED' AND EXISTS (
       SELECT 1 FROM "rfq_lines" l JOIN "indent_lines" il ON il."id" = l."indent_line_id"
       JOIN "rfqs" r ON r."id" = l."rfq_id"
       WHERE il."indent_id" = NEW."id"
         AND (r."status" IN ('DRAFT', 'SENT')
              OR (r."status" = 'AWARDED' AND EXISTS (SELECT 1 FROM "rfq_awards" a WHERE a."rfq_line_id" = l."id")))) THEN
    RAISE EXCEPTION 'Lines of this indent are on an RFQ' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "indents_rfq_guard"
  BEFORE UPDATE ON "indents"
  FOR EACH ROW EXECUTE FUNCTION "indents_rfq_guard"();
