CREATE TYPE "sales_lead_status" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'LOST');
CREATE TYPE "sales_unit_status" AS ENUM ('AVAILABLE', 'RESERVED', 'SOLD', 'INACTIVE');
CREATE TYPE "sales_booking_status" AS ENUM ('DRAFT', 'CONFIRMED', 'CANCELLED');

CREATE TABLE "sales_leads" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "phone" TEXT,
  "email" TEXT,
  "source" TEXT NOT NULL,
  "status" "sales_lead_status" NOT NULL DEFAULT 'NEW',
  "expected_budget_paise" BIGINT,
  "note" TEXT,
  "created_by_id" UUID NOT NULL,
  "created_by_name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "sales_leads_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_leads_budget_nonnegative" CHECK ("expected_budget_paise" IS NULL OR "expected_budget_paise" >= 0)
);
CREATE INDEX "sales_leads_project_status_created_idx" ON "sales_leads" ("project_id", "status", "created_at");
ALTER TABLE "sales_leads" ADD CONSTRAINT "sales_leads_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "sales_units" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "block_id" UUID,
  "code" TEXT NOT NULL,
  "unit_type" TEXT NOT NULL,
  "area" TEXT,
  "price_paise" BIGINT NOT NULL,
  "status" "sales_unit_status" NOT NULL DEFAULT 'AVAILABLE',
  "note" TEXT,
  "created_by_id" UUID NOT NULL,
  "created_by_name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "sales_units_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_units_price_nonnegative" CHECK ("price_paise" >= 0),
  CONSTRAINT "sales_units_project_code_key" UNIQUE ("project_id", "code")
);
CREATE INDEX "sales_units_project_status_code_idx" ON "sales_units" ("project_id", "status", "code");
ALTER TABLE "sales_units" ADD CONSTRAINT "sales_units_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_units" ADD CONSTRAINT "sales_units_block_id_fkey" FOREIGN KEY ("block_id") REFERENCES "project_blocks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "sales_bookings" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "number" TEXT NOT NULL,
  "project_id" UUID NOT NULL,
  "unit_id" UUID NOT NULL,
  "lead_id" UUID,
  "buyer_name" TEXT NOT NULL,
  "phone" TEXT,
  "email" TEXT,
  "booked_on" DATE NOT NULL,
  "sale_price_paise" BIGINT NOT NULL,
  "status" "sales_booking_status" NOT NULL DEFAULT 'DRAFT',
  "note" TEXT,
  "created_by_id" UUID NOT NULL,
  "created_by_name" TEXT NOT NULL,
  "confirmed_by_id" UUID,
  "confirmed_by_name" TEXT,
  "confirmed_at" TIMESTAMPTZ(3),
  "cancelled_by_id" UUID,
  "cancelled_by_name" TEXT,
  "cancelled_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "sales_bookings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_bookings_number_key" UNIQUE ("number"),
  CONSTRAINT "sales_bookings_price_nonnegative" CHECK ("sale_price_paise" >= 0)
);
CREATE INDEX "sales_bookings_project_status_date_idx" ON "sales_bookings" ("project_id", "status", "booked_on");
CREATE UNIQUE INDEX "sales_bookings_one_live_per_unit" ON "sales_bookings" ("unit_id") WHERE "status" IN ('DRAFT', 'CONFIRMED');
ALTER TABLE "sales_bookings" ADD CONSTRAINT "sales_bookings_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_bookings" ADD CONSTRAINT "sales_bookings_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "sales_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_bookings" ADD CONSTRAINT "sales_bookings_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "sales_leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "sales_booking_project_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "sales_units" WHERE "id" = NEW."unit_id" AND "project_id" = NEW."project_id") THEN
    RAISE EXCEPTION 'sales_booking_unit_project_mismatch' USING ERRCODE = '23514';
  END IF;
  IF NEW."lead_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "sales_leads" WHERE "id" = NEW."lead_id" AND "project_id" = NEW."project_id") THEN
    RAISE EXCEPTION 'sales_booking_lead_project_mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "sales_booking_project_guard" BEFORE INSERT OR UPDATE OF "unit_id", "lead_id", "project_id" ON "sales_bookings" FOR EACH ROW EXECUTE FUNCTION "sales_booking_project_guard"();

CREATE TABLE "sales_collections" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "booking_id" UUID NOT NULL,
  "received_on" DATE NOT NULL,
  "amount_paise" BIGINT NOT NULL,
  "method" TEXT NOT NULL,
  "reference" TEXT,
  "note" TEXT,
  "recorded_by_id" UUID NOT NULL,
  "recorded_by_name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sales_collections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_collections_amount_positive" CHECK ("amount_paise" > 0)
);
CREATE INDEX "sales_collections_booking_date_idx" ON "sales_collections" ("booking_id", "received_on");
ALTER TABLE "sales_collections" ADD CONSTRAINT "sales_collections_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "sales_bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "sales_invoices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "number" TEXT NOT NULL,
  "booking_id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "issue_date" DATE NOT NULL,
  "description" TEXT NOT NULL,
  "buyer_name" TEXT NOT NULL,
  "buyer_state_code" TEXT NOT NULL,
  "buyer_gstin" TEXT,
  "taxable_paise" BIGINT NOT NULL,
  "gst_rate_bp" INTEGER NOT NULL,
  "cgst_paise" BIGINT NOT NULL,
  "sgst_paise" BIGINT NOT NULL,
  "igst_paise" BIGINT NOT NULL,
  "total_paise" BIGINT NOT NULL,
  "created_by_id" UUID NOT NULL,
  "created_by_name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sales_invoices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_invoices_number_key" UNIQUE ("number"),
  CONSTRAINT "sales_invoices_booking_id_key" UNIQUE ("booking_id"),
  CONSTRAINT "sales_invoices_amounts_check" CHECK (
    "taxable_paise" > 0 AND "gst_rate_bp" BETWEEN 0 AND 10000 AND "cgst_paise" >= 0 AND
    "sgst_paise" >= 0 AND "igst_paise" >= 0 AND
    "total_paise" = "taxable_paise" + "cgst_paise" + "sgst_paise" + "igst_paise" AND
    (("igst_paise" = 0) OR ("cgst_paise" = 0 AND "sgst_paise" = 0))
  ),
  CONSTRAINT "sales_invoices_state_code_format" CHECK ("buyer_state_code" ~ '^[0-9]{2}$'),
  CONSTRAINT "sales_invoices_gstin_state_match" CHECK ("buyer_gstin" IS NULL OR ("buyer_gstin" ~ '^[0-9]{2}[A-Z0-9]{13}$' AND LEFT("buyer_gstin", 2) = "buyer_state_code"))
);
CREATE INDEX "sales_invoices_project_date_idx" ON "sales_invoices" ("project_id", "issue_date");
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "sales_bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE FUNCTION "sales_invoice_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "sales_bookings" WHERE "id" = NEW."booking_id" AND "project_id" = NEW."project_id" AND "status" = 'CONFIRMED') THEN
    RAISE EXCEPTION 'sales_invoice_requires_confirmed_booking' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "projects" WHERE "id" = NEW."project_id" AND "type" = 'DEVELOPMENT') THEN
    RAISE EXCEPTION 'sales_invoice_requires_development_project' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "sales_invoice_guard" BEFORE INSERT OR UPDATE OF "booking_id", "project_id" ON "sales_invoices" FOR EACH ROW EXECUTE FUNCTION "sales_invoice_guard"();
CREATE FUNCTION "sales_invoices_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'sales_invoices_are_immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "sales_invoices_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "sales_invoices" FOR EACH STATEMENT EXECUTE FUNCTION "sales_invoices_immutable"();

CREATE FUNCTION "sales_collections_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'sales_collections_are_immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "sales_collections_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "sales_collections" FOR EACH STATEMENT EXECUTE FUNCTION "sales_collections_immutable"();

CREATE TABLE "sales_settings" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "lead_sources" JSONB NOT NULL,
  "unit_types" JSONB NOT NULL,
  "collection_methods" JSONB NOT NULL,
  "updated_by_id" UUID,
  "updated_by_name" TEXT,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sales_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_settings_singleton" CHECK ("id" = 1)
);
INSERT INTO "sales_settings" ("id", "lead_sources", "unit_types", "collection_methods", "updated_at") VALUES
  (1, '["Walk-in", "Referral", "Website", "Broker", "Campaign"]', '["Apartment", "Villa", "Shop", "Office"]', '["Bank transfer", "Cheque", "Card", "UPI", "Cash"]', CURRENT_TIMESTAMP);

CREATE OR REPLACE FUNCTION "sales_projects_must_be_development"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "projects" WHERE "id" = NEW."project_id" AND "type" = 'DEVELOPMENT') THEN
    RAISE EXCEPTION 'sales_requires_development_project' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "sales_lead_development_project" BEFORE INSERT OR UPDATE OF "project_id" ON "sales_leads" FOR EACH ROW EXECUTE FUNCTION "sales_projects_must_be_development"();
CREATE TRIGGER "sales_unit_development_project" BEFORE INSERT OR UPDATE OF "project_id" ON "sales_units" FOR EACH ROW EXECUTE FUNCTION "sales_projects_must_be_development"();
CREATE TRIGGER "sales_booking_development_project" BEFORE INSERT OR UPDATE OF "project_id" ON "sales_bookings" FOR EACH ROW EXECUTE FUNCTION "sales_projects_must_be_development"();
CREATE FUNCTION "sales_project_type_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."type" <> 'DEVELOPMENT' AND (
    EXISTS (SELECT 1 FROM "sales_leads" WHERE "project_id" = NEW."id") OR
    EXISTS (SELECT 1 FROM "sales_units" WHERE "project_id" = NEW."id") OR
    EXISTS (SELECT 1 FROM "sales_bookings" WHERE "project_id" = NEW."id") OR
    EXISTS (SELECT 1 FROM "sales_invoices" WHERE "project_id" = NEW."id")
  ) THEN
    RAISE EXCEPTION 'sales_project_type_is_in_use' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "sales_project_type_guard" BEFORE UPDATE OF "type" ON "projects" FOR EACH ROW EXECUTE FUNCTION "sales_project_type_guard"();
