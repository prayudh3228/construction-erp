CREATE TYPE payroll_run_status AS ENUM ('DRAFT','SUBMITTED','APPROVED','PAID');
CREATE TABLE payroll_policy_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), effective_from date NOT NULL UNIQUE,
 employee_pf_rate_bp integer NOT NULL CHECK(employee_pf_rate_bp BETWEEN 0 AND 10000), employee_esi_rate_bp integer NOT NULL CHECK(employee_esi_rate_bp BETWEEN 0 AND 10000), income_tax_rate_bp integer NOT NULL CHECK(income_tax_rate_bp BETWEEN 0 AND 10000), employer_pf_rate_bp integer NOT NULL CHECK(employer_pf_rate_bp BETWEEN 0 AND 10000), employer_esi_rate_bp integer NOT NULL CHECK(employer_esi_rate_bp BETWEEN 0 AND 10000),
 professional_tax_monthly_paise bigint NOT NULL CHECK(professional_tax_monthly_paise >= 0), income_tax_monthly_paise bigint NOT NULL CHECK(income_tax_monthly_paise >= 0), note text,
 created_by_id uuid NOT NULL, created_by_name text NOT NULL, created_at timestamptz(3) NOT NULL DEFAULT now()
);
INSERT INTO payroll_policy_versions(id,effective_from,employee_pf_rate_bp,employee_esi_rate_bp,income_tax_rate_bp,employer_pf_rate_bp,employer_esi_rate_bp,professional_tax_monthly_paise,income_tax_monthly_paise,note,created_by_id,created_by_name)
VALUES(gen_random_uuid(),'2000-01-01',0,0,0,0,0,0,0,'Demo defaults: zero statutory deductions until verified with the company CA. Editable dated policies.',gen_random_uuid(),'Demo defaults');
CREATE TABLE employee_pay_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT, effective_from date NOT NULL,
 monthly_gross_paise bigint NOT NULL CHECK(monthly_gross_paise >= 0), note text, created_by_id uuid NOT NULL, created_by_name text NOT NULL, created_at timestamptz(3) NOT NULL DEFAULT now(), UNIQUE(employee_id,effective_from)
);
CREATE INDEX employee_pay_versions_effective_idx ON employee_pay_versions(employee_id,effective_from);
CREATE TABLE payroll_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), period text NOT NULL UNIQUE CHECK(period ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'), status payroll_run_status NOT NULL DEFAULT 'DRAFT', employee_count integer NOT NULL CHECK(employee_count > 0), gross_paise bigint NOT NULL CHECK(gross_paise >= 0), employee_deductions_paise bigint NOT NULL CHECK(employee_deductions_paise >= 0), employer_contributions_paise bigint NOT NULL CHECK(employer_contributions_paise >= 0), net_paise bigint NOT NULL CHECK(net_paise >= 0),
 created_by_id uuid NOT NULL, created_by_name text NOT NULL, submitted_by_id uuid, submitted_by_name text, approved_by_id uuid, approved_by_name text, paid_by_id uuid, paid_by_name text, updated_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE TABLE payroll_slips (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), run_id uuid NOT NULL REFERENCES payroll_runs(id) ON DELETE RESTRICT, employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT, employee_code text NOT NULL, employee_name text NOT NULL,
 calendar_days integer NOT NULL CHECK(calendar_days BETWEEN 28 AND 31), payable_days double precision NOT NULL CHECK(payable_days >= 0), gross_paise bigint NOT NULL CHECK(gross_paise >= 0), employee_pf_paise bigint NOT NULL CHECK(employee_pf_paise >= 0), employee_esi_paise bigint NOT NULL CHECK(employee_esi_paise >= 0), professional_tax_paise bigint NOT NULL CHECK(professional_tax_paise >= 0), income_tax_paise bigint NOT NULL CHECK(income_tax_paise >= 0), employer_contributions_paise bigint NOT NULL CHECK(employer_contributions_paise >= 0), net_paise bigint NOT NULL CHECK(net_paise >= 0), policy_snapshot jsonb NOT NULL, UNIQUE(run_id,employee_id)
);
CREATE FUNCTION guard_payroll_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Payroll records are immutable'; END $$;
CREATE TRIGGER payroll_slips_immutable BEFORE UPDATE OR DELETE ON payroll_slips FOR EACH ROW EXECUTE FUNCTION guard_payroll_immutable();
CREATE FUNCTION guard_payroll_run_state() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF OLD.period IS DISTINCT FROM NEW.period OR OLD.employee_count IS DISTINCT FROM NEW.employee_count OR OLD.gross_paise IS DISTINCT FROM NEW.gross_paise OR OLD.employee_deductions_paise IS DISTINCT FROM NEW.employee_deductions_paise OR OLD.employer_contributions_paise IS DISTINCT FROM NEW.employer_contributions_paise OR OLD.net_paise IS DISTINCT FROM NEW.net_paise OR OLD.created_by_id IS DISTINCT FROM NEW.created_by_id OR OLD.created_by_name IS DISTINCT FROM NEW.created_by_name THEN RAISE EXCEPTION 'Payroll totals are immutable'; END IF;
 IF NOT ((OLD.status='DRAFT' AND NEW.status='SUBMITTED') OR (OLD.status='SUBMITTED' AND NEW.status='APPROVED') OR (OLD.status='APPROVED' AND NEW.status='PAID')) THEN RAISE EXCEPTION 'Invalid payroll transition'; END IF; RETURN NEW; END $$;
CREATE TRIGGER payroll_run_state_guard BEFORE UPDATE ON payroll_runs FOR EACH ROW EXECUTE FUNCTION guard_payroll_run_state();
CREATE FUNCTION guard_payroll_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Payroll versions are immutable'; END $$;
CREATE TRIGGER payroll_policy_immutable BEFORE UPDATE OR DELETE ON payroll_policy_versions FOR EACH ROW EXECUTE FUNCTION guard_payroll_versions_immutable();
CREATE TRIGGER employee_pay_immutable BEFORE UPDATE OR DELETE ON employee_pay_versions FOR EACH ROW EXECUTE FUNCTION guard_payroll_versions_immutable();
