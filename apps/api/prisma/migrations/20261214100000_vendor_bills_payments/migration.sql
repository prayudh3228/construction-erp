-- Phase 16: AP bill registration with receipt matching, approval, and payment allocation.
CREATE TYPE "vendor_bill_status" AS ENUM ('DRAFT','SUBMITTED','APPROVED','PART_PAID','PAID','REJECTED','CANCELLED');
CREATE TYPE "vendor_payment_status" AS ENUM ('DRAFT','SUBMITTED','APPROVED','PAID','REJECTED','CANCELLED');

CREATE TABLE "accounts_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "payment_methods" JSONB NOT NULL,
  "updated_by_id" UUID, "updated_by_name" TEXT, "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "accounts_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounts_settings_singleton_check" CHECK ("id" = 1),
  CONSTRAINT "accounts_settings_payment_methods_array_check" CHECK (jsonb_typeof("payment_methods") = 'array' AND jsonb_array_length("payment_methods") BETWEEN 1 AND 20)
);
INSERT INTO "accounts_settings" ("id","payment_methods") VALUES (1, '[{"key":"bank_transfer","label":"Bank transfer"},{"key":"cheque","label":"Cheque"},{"key":"cash","label":"Cash"},{"key":"upi","label":"UPI"},{"key":"other","label":"Other"}]'::jsonb);

CREATE TABLE "vendor_bills" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "project_id" UUID NOT NULL, "vendor_id" UUID NOT NULL,
  "purchase_order_id" UUID, "number" TEXT, "supplier_invoice_number" TEXT NOT NULL, "invoice_key" TEXT NOT NULL,
  "invoice_date" DATE NOT NULL, "due_date" DATE NOT NULL, "non_po_reason" TEXT,
  "taxable_paise" BIGINT NOT NULL DEFAULT 0, "tax_paise" BIGINT NOT NULL DEFAULT 0, "total_paise" BIGINT NOT NULL DEFAULT 0,
  "paid_paise" BIGINT NOT NULL DEFAULT 0, "status" "vendor_bill_status" NOT NULL DEFAULT 'DRAFT', "note" TEXT,
  "approval_policy_id" UUID, "route_amount_paise" BIGINT, "round" INTEGER NOT NULL DEFAULT 0,
  "created_by_id" UUID NOT NULL, "created_by_name" TEXT NOT NULL,
  "submitted_at" TIMESTAMPTZ(3), "approved_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "vendor_bills_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vendor_bills_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vendor_bills_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vendor_bills_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vendor_bills_approval_policy_id_fkey" FOREIGN KEY ("approval_policy_id") REFERENCES "approval_policy_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vendor_bills_dates_check" CHECK ("invoice_date" <= "due_date"),
  CONSTRAINT "vendor_bills_amounts_check" CHECK ("taxable_paise" >= 0 AND "tax_paise" >= 0 AND "total_paise" = "taxable_paise" + "tax_paise" AND "paid_paise" BETWEEN 0 AND "total_paise"),
  CONSTRAINT "vendor_bills_route_check" CHECK ("route_amount_paise" IS NULL OR "route_amount_paise" >= 0),
  CONSTRAINT "vendor_bills_link_check" CHECK (("purchase_order_id" IS NULL AND NULLIF(btrim("non_po_reason"), '') IS NOT NULL) OR ("purchase_order_id" IS NOT NULL AND "non_po_reason" IS NULL))
);
CREATE UNIQUE INDEX "vendor_bills_number_key" ON "vendor_bills"("number");
CREATE UNIQUE INDEX "vendor_bills_vendor_invoice_key" ON "vendor_bills"("vendor_id","invoice_key");
CREATE INDEX "vendor_bills_project_id_status_idx" ON "vendor_bills"("project_id","status");
CREATE INDEX "vendor_bills_purchase_order_id_idx" ON "vendor_bills"("purchase_order_id");

CREATE TABLE "vendor_bill_lines" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "bill_id" UUID NOT NULL, "purchase_order_line_id" UUID,
  "receipt_line_id" UUID, "position" INTEGER NOT NULL, "description" TEXT NOT NULL, "unit" TEXT NOT NULL,
  "quantity" DECIMAL(15,3) NOT NULL, "rate_paise" BIGINT NOT NULL, "taxable_paise" BIGINT NOT NULL,
  "gst_rate_bp" INTEGER NOT NULL, "cgst_paise" BIGINT NOT NULL, "sgst_paise" BIGINT NOT NULL,
  "igst_paise" BIGINT NOT NULL, "total_paise" BIGINT NOT NULL,
  CONSTRAINT "vendor_bill_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vendor_bill_lines_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "vendor_bills"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "vendor_bill_lines_purchase_order_line_id_fkey" FOREIGN KEY ("purchase_order_line_id") REFERENCES "purchase_order_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vendor_bill_lines_receipt_line_id_fkey" FOREIGN KEY ("receipt_line_id") REFERENCES "goods_receipt_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vendor_bill_lines_position_key" UNIQUE ("bill_id","position"),
  CONSTRAINT "vendor_bill_lines_values_check" CHECK ("quantity" > 0 AND "rate_paise" >= 0 AND "taxable_paise" >= 0 AND "gst_rate_bp" BETWEEN 0 AND 10000 AND "cgst_paise" >= 0 AND "sgst_paise" >= 0 AND "igst_paise" >= 0 AND "total_paise" = "taxable_paise" + "cgst_paise" + "sgst_paise" + "igst_paise"),
  CONSTRAINT "vendor_bill_lines_po_receipt_check" CHECK (("purchase_order_line_id" IS NULL AND "receipt_line_id" IS NULL) OR ("purchase_order_line_id" IS NOT NULL AND "receipt_line_id" IS NOT NULL))
);
CREATE INDEX "vendor_bill_lines_purchase_order_line_id_idx" ON "vendor_bill_lines"("purchase_order_line_id");
CREATE INDEX "vendor_bill_lines_receipt_line_id_idx" ON "vendor_bill_lines"("receipt_line_id");

CREATE TABLE "vendor_bill_approvals" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "bill_id" UUID NOT NULL, "round" INTEGER NOT NULL, "step" INTEGER NOT NULL,
  "user_id" UUID NOT NULL, "user_name" TEXT NOT NULL, "role_key" TEXT NOT NULL, "role_name" TEXT NOT NULL,
  "note" TEXT, "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vendor_bill_approvals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vendor_bill_approvals_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "vendor_bills"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "vendor_bill_approvals_bill_round_step_key" ON "vendor_bill_approvals"("bill_id","round","step");
CREATE UNIQUE INDEX "vendor_bill_approvals_bill_round_user_key" ON "vendor_bill_approvals"("bill_id","round","user_id");

CREATE TABLE "vendor_payments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "project_id" UUID NOT NULL, "vendor_id" UUID NOT NULL, "number" TEXT,
  "payment_date" DATE NOT NULL, "method" TEXT NOT NULL, "method_label" TEXT NOT NULL, "reference" TEXT, "total_paise" BIGINT NOT NULL,
  "status" "vendor_payment_status" NOT NULL DEFAULT 'DRAFT', "note" TEXT, "approval_policy_id" UUID,
  "route_amount_paise" BIGINT, "round" INTEGER NOT NULL DEFAULT 0, "created_by_id" UUID NOT NULL, "created_by_name" TEXT NOT NULL,
  "submitted_at" TIMESTAMPTZ(3), "approved_at" TIMESTAMPTZ(3),
  "updated_at" TIMESTAMPTZ(3) NOT NULL, "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vendor_payments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vendor_payments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vendor_payments_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vendor_payments_approval_policy_id_fkey" FOREIGN KEY ("approval_policy_id") REFERENCES "approval_policy_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vendor_payments_amount_check" CHECK ("total_paise" > 0 AND ("route_amount_paise" IS NULL OR "route_amount_paise" > 0)),
  CONSTRAINT "vendor_payments_method_check" CHECK ("method" ~ '^[a-z][a-z0-9_]{0,39}$' AND length(btrim("method_label")) BETWEEN 1 AND 60)
);
CREATE UNIQUE INDEX "vendor_payments_number_key" ON "vendor_payments"("number");
CREATE INDEX "vendor_payments_project_id_status_idx" ON "vendor_payments"("project_id","status");
CREATE INDEX "vendor_payments_vendor_id_payment_date_idx" ON "vendor_payments"("vendor_id","payment_date");

CREATE TABLE "vendor_payment_allocations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "payment_id" UUID NOT NULL, "bill_id" UUID NOT NULL, "amount_paise" BIGINT NOT NULL,
  CONSTRAINT "vendor_payment_allocations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vendor_payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "vendor_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "vendor_payment_allocations_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "vendor_bills"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "vendor_payment_allocations_payment_bill_key" UNIQUE ("payment_id","bill_id"),
  CONSTRAINT "vendor_payment_allocations_amount_check" CHECK ("amount_paise" > 0)
);
CREATE INDEX "vendor_payment_allocations_bill_id_idx" ON "vendor_payment_allocations"("bill_id");

CREATE TABLE "vendor_payment_approvals" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "payment_id" UUID NOT NULL, "round" INTEGER NOT NULL, "step" INTEGER NOT NULL,
  "user_id" UUID NOT NULL, "user_name" TEXT NOT NULL, "role_key" TEXT NOT NULL, "role_name" TEXT NOT NULL,
  "note" TEXT, "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vendor_payment_approvals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vendor_payment_approvals_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "vendor_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "vendor_payment_approvals_payment_round_step_key" ON "vendor_payment_approvals"("payment_id","round","step");
CREATE UNIQUE INDEX "vendor_payment_approvals_payment_round_user_key" ON "vendor_payment_approvals"("payment_id","round","user_id");

-- Database guard: bill lines must retain the PO's project/vendor, issued rate and matching receipt.
CREATE FUNCTION "vendor_bill_line_match_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bill_row RECORD; po_row RECORD; po_line RECORD; receipt_row RECORD; already_billed DECIMAL(15,3);
BEGIN
  SELECT * INTO bill_row FROM "vendor_bills" WHERE "id" = NEW."bill_id";
  IF bill_row."status" <> 'DRAFT' THEN RAISE EXCEPTION 'vendor bill lines can only change while draft'; END IF;
  IF NEW."purchase_order_line_id" IS NULL THEN RETURN NEW; END IF;
  SELECT po.*, p."status" AS project_status INTO po_row FROM "purchase_orders" po JOIN "projects" p ON p."id"=po."project_id" WHERE po."id"=bill_row."purchase_order_id";
  SELECT * INTO po_line FROM "purchase_order_lines" WHERE "id"=NEW."purchase_order_line_id";
  SELECT gr.*, gl."purchase_order_line_id", gl."accepted_qty" INTO receipt_row FROM "goods_receipt_lines" gl JOIN "goods_receipts" gr ON gr."id"=gl."receipt_id" WHERE gl."id"=NEW."receipt_line_id";
  IF po_row."id" IS NULL OR po_row."project_id" <> bill_row."project_id" OR po_row."vendor_id" <> bill_row."vendor_id" OR po_row."status" NOT IN ('APPROVED','ISSUED','CLOSED') THEN RAISE EXCEPTION 'bill vendor or project does not match an issued purchase order'; END IF;
  IF po_line."po_id" <> po_row."id" OR po_line."rate_paise" <> NEW."rate_paise" OR po_line."gst_rate_bp" <> NEW."gst_rate_bp" OR receipt_row."id" IS NULL OR receipt_row."purchase_order_line_id" <> po_line."id" OR receipt_row."status" <> 'POSTED' THEN RAISE EXCEPTION 'bill line does not match its purchase order and posted receipt'; END IF;
  SELECT COALESCE(sum(bl."quantity"),0) INTO already_billed FROM "vendor_bill_lines" bl JOIN "vendor_bills" b ON b."id"=bl."bill_id" WHERE bl."receipt_line_id"=NEW."receipt_line_id" AND b."status" <> 'DRAFT' AND b."status" NOT IN ('REJECTED','CANCELLED') AND bl."id" <> NEW."id";
  IF already_billed + NEW."quantity" > receipt_row."accepted_qty" THEN RAISE EXCEPTION 'bill quantity exceeds accepted receipt quantity'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "vendor_bill_lines_match_guard" BEFORE INSERT OR UPDATE ON "vendor_bill_lines" FOR EACH ROW EXECUTE FUNCTION "vendor_bill_line_match_guard"();

CREATE FUNCTION "vendor_bill_line_delete_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT "status" FROM "vendor_bills" WHERE "id"=OLD."bill_id") <> 'DRAFT' THEN RAISE EXCEPTION 'vendor bill lines are locked after submission'; END IF;
  RETURN OLD;
END; $$;
CREATE TRIGGER "vendor_bill_lines_delete_guard" BEFORE DELETE ON "vendor_bill_lines" FOR EACH ROW EXECUTE FUNCTION "vendor_bill_line_delete_guard"();

CREATE FUNCTION "vendor_bill_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'DRAFT' AND
    (to_jsonb(NEW) - ARRAY['status','paid_paise','updated_at','submitted_at','approved_at']::text[]) IS DISTINCT FROM
    (to_jsonb(OLD) - ARRAY['status','paid_paise','updated_at','submitted_at','approved_at']::text[]) THEN
    RAISE EXCEPTION 'vendor bill details are locked after submission';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "vendor_bills_guard" BEFORE UPDATE ON "vendor_bills" FOR EACH ROW EXECUTE FUNCTION "vendor_bill_guard"();

CREATE FUNCTION "vendor_payment_allocation_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE payment_row RECORD; bill_row RECORD; allocated BIGINT;
BEGIN
  SELECT * INTO payment_row FROM "vendor_payments" WHERE "id"=NEW."payment_id";
  SELECT * INTO bill_row FROM "vendor_bills" WHERE "id"=NEW."bill_id";
  IF payment_row."status" <> 'DRAFT' THEN RAISE EXCEPTION 'payment allocations can only change while draft'; END IF;
  IF bill_row."status" NOT IN ('APPROVED','PART_PAID') OR bill_row."vendor_id" <> payment_row."vendor_id" OR bill_row."project_id" <> payment_row."project_id" THEN RAISE EXCEPTION 'payment must allocate to an approved bill for the same project and vendor'; END IF;
  SELECT COALESCE(sum(a."amount_paise"),0) INTO allocated FROM "vendor_payment_allocations" a JOIN "vendor_payments" p ON p."id"=a."payment_id" WHERE a."bill_id"=NEW."bill_id" AND a."id" <> NEW."id" AND p."status" <> 'PAID';
  IF bill_row."paid_paise" + allocated + NEW."amount_paise" > bill_row."total_paise" THEN RAISE EXCEPTION 'payment allocation exceeds bill balance'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "vendor_payment_allocations_guard" BEFORE INSERT OR UPDATE ON "vendor_payment_allocations" FOR EACH ROW EXECUTE FUNCTION "vendor_payment_allocation_guard"();

CREATE FUNCTION "vendor_payment_allocation_delete_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT "status" FROM "vendor_payments" WHERE "id"=OLD."payment_id") <> 'DRAFT' THEN RAISE EXCEPTION 'payment allocations are locked after submission'; END IF;
  RETURN OLD;
END; $$;
CREATE TRIGGER "vendor_payment_allocations_delete_guard" BEFORE DELETE ON "vendor_payment_allocations" FOR EACH ROW EXECUTE FUNCTION "vendor_payment_allocation_delete_guard"();

CREATE FUNCTION "vendor_payment_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" <> 'DRAFT' AND
    (to_jsonb(NEW) - ARRAY['status','updated_at','approved_at','note']::text[]) IS DISTINCT FROM
    (to_jsonb(OLD) - ARRAY['status','updated_at','approved_at','note']::text[]) THEN
    RAISE EXCEPTION 'payment details are locked after submission';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "vendor_payments_guard" BEFORE UPDATE ON "vendor_payments" FOR EACH ROW EXECUTE FUNCTION "vendor_payment_guard"();

CREATE FUNCTION "vendor_approval_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'approval history is append-only'; END; $$;
CREATE TRIGGER "vendor_bill_approvals_no_update_delete" BEFORE UPDATE OR DELETE ON "vendor_bill_approvals" FOR EACH ROW EXECUTE FUNCTION "vendor_approval_append_only"();
CREATE TRIGGER "vendor_payment_approvals_no_update_delete" BEFORE UPDATE OR DELETE ON "vendor_payment_approvals" FOR EACH ROW EXECUTE FUNCTION "vendor_approval_append_only"();
