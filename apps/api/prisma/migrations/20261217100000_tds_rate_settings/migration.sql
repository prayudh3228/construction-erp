CREATE TABLE tds_rate_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_key text NOT NULL REFERENCES tds_categories(key) ON DELETE RESTRICT,
  effective_from date NOT NULL,
  section_ref text NOT NULL,
  rate_bp integer NOT NULL CHECK (rate_bp BETWEEN 0 AND 10000),
  threshold_paise bigint NOT NULL CHECK (threshold_paise >= 0),
  single_transaction_threshold_paise bigint NOT NULL CHECK (single_transaction_threshold_paise >= 0),
  no_pan_rate_bp integer NOT NULL CHECK (no_pan_rate_bp BETWEEN 0 AND 10000),
  note text,
  created_by_id uuid NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT tds_rate_versions_category_date_key UNIQUE (category_key, effective_from)
);
CREATE INDEX tds_rate_versions_category_effective_idx ON tds_rate_versions(category_key, effective_from);
ALTER TABLE tds_rate_versions
  ADD CONSTRAINT tds_rate_versions_section_ref_check CHECK (length(section_ref) BETWEEN 1 AND 80),
  ADD CONSTRAINT tds_rate_versions_note_check CHECK (note IS NULL OR length(note) <= 500);
CREATE FUNCTION tds_rate_versions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Dated TDS settings are immutable; add a new dated version' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.effective_from <= (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'TDS settings in force or past cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER tds_rate_versions_guard
  BEFORE UPDATE OR DELETE ON tds_rate_versions
  FOR EACH ROW EXECUTE FUNCTION tds_rate_versions_guard();

ALTER TABLE vendor_payments
  ADD COLUMN gross_paise bigint NOT NULL DEFAULT 0 CHECK (gross_paise >= 0),
  ADD COLUMN tds_paise bigint NOT NULL DEFAULT 0 CHECK (tds_paise >= 0);
UPDATE vendor_payments SET gross_paise = total_paise;
ALTER TABLE vendor_payments
  ADD CONSTRAINT vendor_payments_gross_tds_check CHECK (gross_paise = total_paise + tds_paise);

CREATE OR REPLACE FUNCTION vendor_payment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'APPROVED' AND NEW.status = 'PAID' THEN
    IF (to_jsonb(NEW) - ARRAY['status','updated_at','note','approved_at','total_paise','gross_paise','tds_paise']::text[])
      IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['status','updated_at','note','approved_at','total_paise','gross_paise','tds_paise']::text[])
      OR NEW.gross_paise <> OLD.total_paise
      OR NEW.total_paise + NEW.tds_paise <> NEW.gross_paise
      OR NEW.total_paise <= 0
    THEN RAISE EXCEPTION 'payment settlement may only add a valid TDS split' USING ERRCODE = 'check_violation'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'DRAFT' AND
    (to_jsonb(NEW) - ARRAY['status','updated_at','approved_at','note']::text[]) IS DISTINCT FROM
    (to_jsonb(OLD) - ARRAY['status','updated_at','approved_at','note']::text[]) THEN
    RAISE EXCEPTION 'payment details are locked after submission';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE tds_deductions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL UNIQUE REFERENCES vendor_payments(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  vendor_id uuid NOT NULL REFERENCES parties(id) ON DELETE RESTRICT,
  source_bill_ids uuid[] NOT NULL CHECK (cardinality(source_bill_ids) > 0),
  category_key text NOT NULL,
  category_name text NOT NULL,
  section_ref text NOT NULL,
  effective_from date NOT NULL,
  deduction_date date NOT NULL,
  tax_year text NOT NULL,
  rate_bp integer NOT NULL CHECK (rate_bp BETWEEN 0 AND 10000),
  base_paise bigint NOT NULL CHECK (base_paise >= 0),
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  pan_available boolean NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CHECK (amount_paise <= base_paise)
);
CREATE INDEX tds_deductions_tax_year_vendor_category_idx ON tds_deductions(tax_year, vendor_id, category_key);
CREATE INDEX tds_deductions_project_date_idx ON tds_deductions(project_id, deduction_date);
CREATE FUNCTION tds_deductions_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'TDS deductions are append-only' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER tds_deductions_immutable
  BEFORE UPDATE OR DELETE ON tds_deductions
  FOR EACH ROW EXECUTE FUNCTION tds_deductions_immutable();

CREATE TABLE tds_deposits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_year text NOT NULL CHECK (tax_year ~ '^20[0-9]{2}-[0-9]{2}$'),
  deposit_date date NOT NULL,
  challan_number text NOT NULL CHECK (length(challan_number) BETWEEN 1 AND 50),
  bsr_code text NOT NULL CHECK (bsr_code ~ '^[0-9]{7}$'),
  serial_number text NOT NULL CHECK (serial_number ~ '^[0-9]{5}$'),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  note text CHECK (note IS NULL OR length(note) <= 500),
  created_by_id uuid NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (bsr_code, serial_number)
);
CREATE INDEX tds_deposits_tax_year_date_idx ON tds_deposits(tax_year, deposit_date);
CREATE TRIGGER tds_deposits_immutable
  BEFORE UPDATE OR DELETE ON tds_deposits
  FOR EACH ROW EXECUTE FUNCTION tds_deductions_immutable();

-- Deliberately illustrative demo starting points; verify with the company's CA before go-live.
INSERT INTO tds_rate_versions
  (category_key, effective_from, section_ref, rate_bp, threshold_paise, single_transaction_threshold_paise, no_pan_rate_bp, note, created_by_id, created_by_name)
SELECT key, DATE '2026-04-01',
  CASE key WHEN 'contractor' THEN 'Demo: contract payments'
    WHEN 'professional' THEN 'Demo: professional services'
    WHEN 'rent_machinery' THEN 'Demo: machinery rent'
    WHEN 'rent_property' THEN 'Demo: property rent'
    WHEN 'commission' THEN 'Demo: commission'
    WHEN 'goods' THEN 'Demo: purchase of goods'
    ELSE 'Demo: no deduction' END,
  CASE key WHEN 'contractor' THEN 200 WHEN 'professional' THEN 1000 WHEN 'rent_machinery' THEN 1000
    WHEN 'rent_property' THEN 1000 WHEN 'commission' THEN 200 WHEN 'goods' THEN 100 ELSE 0 END,
  CASE key WHEN 'contractor' THEN 3000000 WHEN 'professional' THEN 3000000
    WHEN 'rent_machinery' THEN 2400000 WHEN 'rent_property' THEN 2400000
    WHEN 'commission' THEN 1500000 WHEN 'goods' THEN 5000000 ELSE 0 END,
  CASE key WHEN 'contractor' THEN 3000000 WHEN 'professional' THEN 3000000
    WHEN 'rent_machinery' THEN 2400000 WHEN 'rent_property' THEN 2400000
    WHEN 'commission' THEN 1500000 WHEN 'goods' THEN 5000000 ELSE 0 END,
  2000, 'Illustrative demo settings; section references and rates must be reviewed by the company CA.',
  '00000000-0000-4000-8000-000000000001', 'Demo settings'
FROM tds_categories
WHERE key IN ('contractor','professional','rent_machinery','rent_property','commission','goods')
ON CONFLICT (category_key, effective_from) DO NOTHING;
