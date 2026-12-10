CREATE TYPE employee_exit_status AS ENUM ('DRAFT','SUBMITTED','APPROVED','COMPLETED');
CREATE TABLE employee_exits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), employee_id uuid NOT NULL UNIQUE REFERENCES employees(id) ON DELETE RESTRICT,
 last_working_date date NOT NULL, reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500), status employee_exit_status NOT NULL DEFAULT 'DRAFT',
 clearances jsonb NOT NULL CHECK(jsonb_typeof(clearances)='array'), gross_settlement_paise bigint NOT NULL DEFAULT 0 CHECK(gross_settlement_paise>=0), deductions_paise bigint NOT NULL DEFAULT 0 CHECK(deductions_paise>=0 AND deductions_paise<=gross_settlement_paise), net_settlement_paise bigint NOT NULL DEFAULT 0 CHECK(net_settlement_paise=gross_settlement_paise-deductions_paise), note text,
 created_by_id uuid NOT NULL, created_by_name text NOT NULL, submitted_by_id uuid, submitted_by_name text, approved_by_id uuid, approved_by_name text, completed_by_id uuid, completed_by_name text, created_at timestamptz(3) NOT NULL DEFAULT now(), updated_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE FUNCTION guard_employee_exit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF OLD.status <> 'DRAFT' AND (OLD.employee_id IS DISTINCT FROM NEW.employee_id OR OLD.last_working_date IS DISTINCT FROM NEW.last_working_date OR OLD.reason IS DISTINCT FROM NEW.reason OR OLD.clearances IS DISTINCT FROM NEW.clearances OR OLD.gross_settlement_paise IS DISTINCT FROM NEW.gross_settlement_paise OR OLD.deductions_paise IS DISTINCT FROM NEW.deductions_paise OR OLD.net_settlement_paise IS DISTINCT FROM NEW.net_settlement_paise) THEN RAISE EXCEPTION 'Submitted exit content cannot be changed'; END IF;
 IF NOT ((OLD.status='DRAFT' AND NEW.status IN ('DRAFT','SUBMITTED')) OR (OLD.status='SUBMITTED' AND NEW.status='APPROVED') OR (OLD.status='APPROVED' AND NEW.status='COMPLETED')) THEN RAISE EXCEPTION 'Invalid employee exit transition'; END IF; RETURN NEW; END $$;
CREATE TRIGGER employee_exit_guard BEFORE UPDATE ON employee_exits FOR EACH ROW EXECUTE FUNCTION guard_employee_exit();
