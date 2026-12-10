CREATE TYPE gst_itc_status AS ENUM ('PENDING', 'ELIGIBLE', 'BLOCKED');
CREATE TYPE gst_statement_match AS ENUM ('UNCHECKED', 'MATCHED', 'MISMATCH', 'NOT_IN_STATEMENT');

CREATE TABLE gst_credit_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL UNIQUE REFERENCES vendor_bills(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  vendor_id uuid NOT NULL REFERENCES parties(id) ON DELETE RESTRICT,
  tax_period text NOT NULL CHECK (tax_period ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  gstin_snapshot text,
  taxable_paise bigint NOT NULL CHECK (taxable_paise >= 0),
  cgst_paise bigint NOT NULL CHECK (cgst_paise >= 0),
  sgst_paise bigint NOT NULL CHECK (sgst_paise >= 0),
  igst_paise bigint NOT NULL CHECK (igst_paise >= 0),
  itc_status gst_itc_status NOT NULL DEFAULT 'PENDING',
  statement_match gst_statement_match NOT NULL DEFAULT 'UNCHECKED',
  statement_tax_paise bigint CHECK (statement_tax_paise IS NULL OR statement_tax_paise >= 0),
  reason text,
  note text,
  reviewed_by_id uuid,
  reviewed_by_name text,
  reviewed_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  CHECK (length(tax_period) = 7),
  CHECK (cgst_paise + sgst_paise + igst_paise >= 0),
  CHECK (reason IS NULL OR length(reason) <= 500),
  CHECK (note IS NULL OR length(note) <= 500),
  CHECK (itc_status <> 'ELIGIBLE' OR (statement_match = 'MATCHED' AND statement_tax_paise = cgst_paise + sgst_paise + igst_paise)),
  CHECK (itc_status <> 'BLOCKED' OR length(btrim(reason)) > 0),
  CHECK (statement_match NOT IN ('MISMATCH','NOT_IN_STATEMENT') OR length(btrim(reason)) > 0)
);
CREATE INDEX gst_credit_reviews_period_status_idx ON gst_credit_reviews(tax_period, itc_status);
CREATE INDEX gst_credit_reviews_project_period_idx ON gst_credit_reviews(project_id, tax_period);

CREATE FUNCTION gst_credit_review_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW.bill_id IS DISTINCT FROM OLD.bill_id OR
    NEW.project_id IS DISTINCT FROM OLD.project_id OR
    NEW.vendor_id IS DISTINCT FROM OLD.vendor_id OR
    NEW.tax_period IS DISTINCT FROM OLD.tax_period OR
    NEW.gstin_snapshot IS DISTINCT FROM OLD.gstin_snapshot OR
    NEW.taxable_paise IS DISTINCT FROM OLD.taxable_paise OR
    NEW.cgst_paise IS DISTINCT FROM OLD.cgst_paise OR
    NEW.sgst_paise IS DISTINCT FROM OLD.sgst_paise OR
    NEW.igst_paise IS DISTINCT FROM OLD.igst_paise
  ) THEN
    RAISE EXCEPTION 'GST source bill snapshots are immutable; create a correction workflow' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'GST review history cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER gst_credit_reviews_guard
  BEFORE UPDATE OR DELETE ON gst_credit_reviews
  FOR EACH ROW EXECUTE FUNCTION gst_credit_review_guard();

INSERT INTO gst_credit_reviews
  (bill_id, project_id, vendor_id, tax_period, gstin_snapshot, taxable_paise, cgst_paise, sgst_paise, igst_paise)
SELECT b.id, b.project_id, b.vendor_id, to_char(b.invoice_date, 'YYYY-MM'), p.gstin,
  b.taxable_paise,
  COALESCE(sum(l.cgst_paise), 0),
  COALESCE(sum(l.sgst_paise), 0),
  COALESCE(sum(l.igst_paise), 0)
FROM vendor_bills b
JOIN parties p ON p.id = b.vendor_id
LEFT JOIN vendor_bill_lines l ON l.bill_id = b.id
WHERE b.status IN ('APPROVED', 'PART_PAID', 'PAID')
GROUP BY b.id, p.gstin
ON CONFLICT (bill_id) DO NOTHING;
