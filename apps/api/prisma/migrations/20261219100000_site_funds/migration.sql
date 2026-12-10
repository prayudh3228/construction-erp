CREATE TYPE site_fund_status AS ENUM ('DRAFT','SUBMITTED','APPROVED','ISSUED','SETTLED');

CREATE TABLE site_fund_vouchers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text UNIQUE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  date date NOT NULL,
  custodian text NOT NULL CHECK (length(btrim(custodian)) BETWEEN 1 AND 120),
  purpose text NOT NULL CHECK (length(btrim(purpose)) BETWEEN 1 AND 500),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  status site_fund_status NOT NULL DEFAULT 'DRAFT',
  returned_paise bigint NOT NULL DEFAULT 0 CHECK (returned_paise >= 0),
  settled_on date,
  settlement_note text CHECK (settlement_note IS NULL OR length(settlement_note) <= 500),
  route_amount_paise bigint CHECK (route_amount_paise IS NULL OR route_amount_paise > 0),
  approval_policy_id uuid REFERENCES approval_policy_versions(id) ON DELETE RESTRICT,
  round integer NOT NULL DEFAULT 0 CHECK (round >= 0),
  created_by_id uuid,
  created_by_name text,
  submitted_by_id uuid,
  submitted_by_name text,
  approved_by_id uuid,
  approved_by_name text,
  issued_by_id uuid,
  issued_by_name text,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('SUBMITTED','APPROVED','ISSUED','SETTLED') OR (number IS NOT NULL AND route_amount_paise = amount_paise)),
  CHECK (status NOT IN ('SETTLED') OR settled_on IS NOT NULL)
);
CREATE INDEX site_fund_vouchers_project_date_idx ON site_fund_vouchers(project_id, date);
CREATE INDEX site_fund_vouchers_status_date_idx ON site_fund_vouchers(status, date);

CREATE TABLE site_fund_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  voucher_id uuid NOT NULL REFERENCES site_fund_vouchers(id) ON DELETE RESTRICT,
  position integer NOT NULL CHECK (position > 0),
  date date NOT NULL,
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 240),
  category text NOT NULL CHECK (length(btrim(category)) BETWEEN 1 AND 100),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  receipt_reference text CHECK (receipt_reference IS NULL OR length(receipt_reference) <= 120),
  UNIQUE(voucher_id, position)
);

CREATE TABLE site_fund_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  voucher_id uuid NOT NULL REFERENCES site_fund_vouchers(id) ON DELETE RESTRICT,
  round integer NOT NULL CHECK (round > 0),
  step integer NOT NULL CHECK (step > 0),
  user_id uuid NOT NULL,
  user_name text NOT NULL,
  role_key text NOT NULL,
  role_name text NOT NULL,
  note text,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE(voucher_id, round, step)
);

CREATE FUNCTION site_fund_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN RAISE EXCEPTION 'Only draft site fund vouchers may be deleted' USING ERRCODE = 'check_violation'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'DRAFT' AND (
    NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.date IS DISTINCT FROM OLD.date OR
    NEW.custodian IS DISTINCT FROM OLD.custodian OR NEW.purpose IS DISTINCT FROM OLD.purpose OR
    NEW.amount_paise IS DISTINCT FROM OLD.amount_paise OR NEW.number IS DISTINCT FROM OLD.number
  ) THEN RAISE EXCEPTION 'Submitted site fund voucher terms are immutable' USING ERRCODE = 'check_violation'; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'DRAFT' AND NEW.status = 'SUBMITTED') OR
    (OLD.status = 'SUBMITTED' AND NEW.status = 'DRAFT') OR
    (OLD.status = 'SUBMITTED' AND NEW.status = 'APPROVED') OR
    (OLD.status = 'APPROVED' AND NEW.status = 'ISSUED') OR
    (OLD.status = 'ISSUED' AND NEW.status = 'SETTLED')
  ) THEN RAISE EXCEPTION 'Invalid site fund voucher state transition' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER site_fund_vouchers_guard BEFORE UPDATE OR DELETE ON site_fund_vouchers
  FOR EACH ROW EXECUTE FUNCTION site_fund_guard();

CREATE FUNCTION site_fund_expense_guard() RETURNS trigger AS $$
DECLARE voucher_status site_fund_status;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Site fund expense records are immutable' USING ERRCODE = 'check_violation'; END IF;
  SELECT status INTO voucher_status FROM site_fund_vouchers WHERE id = NEW.voucher_id;
  IF voucher_status <> 'ISSUED' THEN RAISE EXCEPTION 'Expenses can only be recorded for an issued site fund' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER site_fund_expenses_guard BEFORE INSERT OR UPDATE OR DELETE ON site_fund_expenses
  FOR EACH ROW EXECUTE FUNCTION site_fund_expense_guard();

CREATE FUNCTION site_fund_approval_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Site fund approval history is immutable' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER site_fund_approvals_guard BEFORE INSERT OR UPDATE OR DELETE ON site_fund_approvals
  FOR EACH ROW EXECUTE FUNCTION site_fund_approval_guard();
