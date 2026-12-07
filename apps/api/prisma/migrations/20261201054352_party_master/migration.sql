-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "client_party_id" UUID;

-- CreateTable
CREATE TABLE "party_groups" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "nature" TEXT,
    "parent_id" UUID,
    "system" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "party_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tds_categories" (
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tds_categories_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "parties" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tally_name" TEXT NOT NULL,
    "legal_name" TEXT NOT NULL,
    "match_keys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "group_id" UUID NOT NULL,
    "is_creditor" BOOLEAN NOT NULL,
    "is_debtor" BOOLEAN NOT NULL,
    "constitution" TEXT NOT NULL,
    "gst_registration" TEXT NOT NULL,
    "gstin" TEXT,
    "pan" TEXT,
    "state_code" TEXT,
    "address" TEXT,
    "city" TEXT,
    "pin_code" TEXT,
    "contact_person" TEXT,
    "phone" TEXT,
    "phone_key" TEXT,
    "email" TEXT,
    "credit_period_days" INTEGER,
    "tds_category_key" TEXT,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "inactive_reason" TEXT,
    "merged_into_id" UUID,
    "merged_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "parties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "party_bank_accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "party_id" UUID NOT NULL,
    "account_name" TEXT NOT NULL,
    "number_encrypted" TEXT NOT NULL,
    "number_hash" TEXT NOT NULL,
    "number_last4" TEXT NOT NULL,
    "number_length" INTEGER NOT NULL,
    "ifsc" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "branch" TEXT,
    "primary" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "party_bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "party_groups_parent_id_idx" ON "party_groups"("parent_id");

-- CreateIndex
CREATE INDEX "parties_group_id_idx" ON "parties"("group_id");

-- CreateIndex
CREATE INDEX "parties_pan_idx" ON "parties"("pan");

-- CreateIndex
CREATE INDEX "parties_phone_key_idx" ON "parties"("phone_key");

-- CreateIndex
CREATE INDEX "parties_email_idx" ON "parties"("email");

-- CreateIndex
CREATE INDEX "parties_merged_into_id_idx" ON "parties"("merged_into_id");

-- CreateIndex
CREATE INDEX "party_bank_accounts_number_hash_idx" ON "party_bank_accounts"("number_hash");

-- CreateIndex
CREATE UNIQUE INDEX "party_bank_accounts_party_id_number_hash_key" ON "party_bank_accounts"("party_id", "number_hash");

-- CreateIndex
CREATE INDEX "projects_client_party_id_idx" ON "projects"("client_party_id");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_client_party_id_fkey" FOREIGN KEY ("client_party_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_groups" ADD CONSTRAINT "party_groups_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "party_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parties" ADD CONSTRAINT "parties_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "party_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parties" ADD CONSTRAINT "parties_tds_category_key_fkey" FOREIGN KEY ("tds_category_key") REFERENCES "tds_categories"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parties" ADD CONSTRAINT "parties_merged_into_id_fkey" FOREIGN KEY ("merged_into_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_bank_accounts" ADD CONSTRAINT "party_bank_accounts_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Phase 6 rules the database itself enforces (the API checks the same with friendlier messages).

-- Groups: the two primary groups carry the nature and no parent; every other group has a parent
-- and takes its primary's nature. A group never moves (parent fixed), so no loops can form.
ALTER TABLE "party_groups"
  ADD CONSTRAINT "party_groups_name_not_blank" CHECK (length(trim("name")) > 0),
  ADD CONSTRAINT "party_groups_shape" CHECK (
    ("parent_id" IS NULL AND "nature" IN ('creditor', 'debtor'))
    OR ("parent_id" IS NOT NULL AND "nature" IS NULL)
  ),
  ADD CONSTRAINT "party_groups_not_own_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
CREATE UNIQUE INDEX "party_groups_name_key" ON "party_groups"(lower("name"));

CREATE FUNCTION "party_groups_parent_is_fixed"() RETURNS trigger AS $$
BEGIN
  IF NEW."parent_id" IS DISTINCT FROM OLD."parent_id" OR NEW."nature" IS DISTINCT FROM OLD."nature" THEN
    RAISE EXCEPTION 'A party group cannot move or change nature (group %)', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "party_groups_parent_is_fixed"
  BEFORE UPDATE OF "parent_id", "nature" ON "party_groups"
  FOR EACH ROW EXECUTE FUNCTION "party_groups_parent_is_fixed"();

-- The two Tally primary groups. Names fixed by the API (system groups).
INSERT INTO "party_groups" ("name", "nature", "system", "updated_at") VALUES
  ('Sundry Creditors', 'creditor', true, CURRENT_TIMESTAMP),
  ('Sundry Debtors', 'debtor', true, CURRENT_TIMESTAMP);

-- TDS categories (A90). Starting list only: names follow the payment types of the Income-tax Act,
-- 1961 (sections 194C, 194J, 194I, 194H, 194Q). The Income-tax Act, 2025 renumbers these from
-- 01-04-2026. VERIFY WITH THE COMPANY'S CA BEFORE GO-LIVE. Rates and thresholds come in Phase 19
-- as dated settings; nothing here is a rate.
INSERT INTO "tds_categories" ("key", "name", "description", "sort_order", "updated_at") VALUES
  ('contractor', 'Contractors and sub-contractors', 'Works contracts and labour supply (194C under the 1961 Act). Verify with the company''s CA before go-live.', 1, CURRENT_TIMESTAMP),
  ('professional', 'Professional or technical services', 'Consultants, architects, engineers (194J under the 1961 Act). Verify with the company''s CA before go-live.', 2, CURRENT_TIMESTAMP),
  ('rent_machinery', 'Rent of plant and machinery', 'Hired equipment (194I under the 1961 Act). Verify with the company''s CA before go-live.', 3, CURRENT_TIMESTAMP),
  ('rent_property', 'Rent of land or building', 'Site offices, stores, land (194I under the 1961 Act). Verify with the company''s CA before go-live.', 4, CURRENT_TIMESTAMP),
  ('commission', 'Commission or brokerage', 'Agents and brokers (194H under the 1961 Act). Verify with the company''s CA before go-live.', 5, CURRENT_TIMESTAMP),
  ('goods', 'Purchase of goods', 'Large material suppliers (194Q under the 1961 Act). Verify with the company''s CA before go-live.', 6, CURRENT_TIMESTAMP),
  ('not_applicable', 'No TDS', 'Parties from whom no tax is deducted. Verify with the company''s CA before go-live.', 7, CURRENT_TIMESTAMP);

ALTER TABLE "tds_categories"
  ADD CONSTRAINT "tds_categories_key_format" CHECK ("key" ~ '^[a-z][a-z0-9_]{1,39}$');

-- Parties.
ALTER TABLE "parties"
  ADD CONSTRAINT "parties_tally_name_not_blank" CHECK (length(trim("tally_name")) > 0),
  ADD CONSTRAINT "parties_legal_name_not_blank" CHECK (length(trim("legal_name")) > 0),
  ADD CONSTRAINT "parties_has_a_role" CHECK ("is_creditor" OR "is_debtor"),
  ADD CONSTRAINT "parties_constitution_known" CHECK ("constitution" IN
    ('individual', 'huf', 'firm', 'llp', 'company', 'trust', 'aop', 'government', 'other')),
  ADD CONSTRAINT "parties_gst_registration_known" CHECK ("gst_registration" IN
    ('regular', 'composition', 'unregistered', 'overseas')),
  ADD CONSTRAINT "parties_gstin_fits_registration" CHECK (
    ("gst_registration" IN ('regular', 'composition') AND "gstin" IS NOT NULL)
    OR ("gst_registration" IN ('unregistered', 'overseas') AND "gstin" IS NULL)
  ),
  ADD CONSTRAINT "parties_gstin_format" CHECK ("gstin" IS NULL OR "gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  ADD CONSTRAINT "parties_pan_format" CHECK ("pan" IS NULL OR "pan" ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  ADD CONSTRAINT "parties_gstin_holds_pan" CHECK ("gstin" IS NULL OR "pan" IS NULL OR substr("gstin", 3, 10) = "pan"),
  ADD CONSTRAINT "parties_credit_period_range" CHECK ("credit_period_days" IS NULL OR "credit_period_days" BETWEEN 0 AND 365),
  ADD CONSTRAINT "parties_merged_is_inactive" CHECK ("merged_into_id" IS NULL OR (NOT "active" AND "merged_at" IS NOT NULL)),
  ADD CONSTRAINT "parties_not_merged_into_self" CHECK ("merged_into_id" IS NULL OR "merged_into_id" <> "id");

-- Duplicate checks the database guarantees: one Tally ledger name (ignoring case), and one live
-- party per GSTIN (a merged-away party keeps its GSTIN for history).
CREATE UNIQUE INDEX "parties_tally_name_key" ON "parties"(lower("tally_name"));
CREATE UNIQUE INDEX "parties_gstin_key" ON "parties"("gstin") WHERE "gstin" IS NOT NULL AND "merged_into_id" IS NULL;
CREATE INDEX "parties_match_keys_idx" ON "parties" USING GIN ("match_keys");

-- A merge is final: once merged, a party stays merged into the same party.
CREATE FUNCTION "parties_merge_is_final"() RETURNS trigger AS $$
BEGIN
  IF OLD."merged_into_id" IS NOT NULL AND (
    NEW."merged_into_id" IS DISTINCT FROM OLD."merged_into_id" OR NEW."active"
  ) THEN
    RAISE EXCEPTION 'Party % was merged into another party; it cannot change back', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "parties_merge_is_final"
  BEFORE UPDATE OF "merged_into_id", "active" ON "parties"
  FOR EACH ROW EXECUTE FUNCTION "parties_merge_is_final"();

-- Bank accounts: the number is never stored in plain text and never changes once added.
ALTER TABLE "party_bank_accounts"
  ADD CONSTRAINT "party_bank_accounts_encrypted" CHECK ("number_encrypted" LIKE 'v1:%'),
  ADD CONSTRAINT "party_bank_accounts_last4_format" CHECK ("number_last4" ~ '^[0-9]{1,4}$'),
  ADD CONSTRAINT "party_bank_accounts_ifsc_format" CHECK ("ifsc" ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  ADD CONSTRAINT "party_bank_accounts_name_not_blank" CHECK (length(trim("account_name")) > 0);
CREATE UNIQUE INDEX "party_bank_accounts_one_primary" ON "party_bank_accounts"("party_id") WHERE "primary" AND "active";

CREATE FUNCTION "party_bank_accounts_number_is_fixed"() RETURNS trigger AS $$
BEGIN
  IF NEW."number_encrypted" IS DISTINCT FROM OLD."number_encrypted"
     OR NEW."number_hash" IS DISTINCT FROM OLD."number_hash"
     OR NEW."party_id" IS DISTINCT FROM OLD."party_id" THEN
    RAISE EXCEPTION 'A bank account number cannot be changed (account %); add a new account', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "party_bank_accounts_number_is_fixed"
  BEFORE UPDATE OF "number_encrypted", "number_hash", "party_id" ON "party_bank_accounts"
  FOR EACH ROW EXECUTE FUNCTION "party_bank_accounts_number_is_fixed"();
