CREATE TYPE employee_status AS ENUM ('ACTIVE','INACTIVE');
CREATE TYPE attendance_status AS ENUM ('PRESENT','ABSENT','HALF_DAY','LEAVE','REST_DAY');
CREATE TYPE leave_request_status AS ENUM ('DRAFT','SUBMITTED','APPROVED','RETURNED','REJECTED');

CREATE TABLE employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (length(btrim(code)) BETWEEN 1 AND 40),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  department text NOT NULL CHECK (length(btrim(department)) BETWEEN 1 AND 100),
  designation text NOT NULL CHECK (length(btrim(designation)) BETWEEN 1 AND 100),
  phone text CHECK (phone IS NULL OR length(phone) <= 30),
  email text UNIQUE,
  joined_on date NOT NULL,
  user_id uuid UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  status employee_status NOT NULL DEFAULT 'ACTIVE',
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX employees_status_name_idx ON employees(status, name);

CREATE TABLE attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  date date NOT NULL,
  status attendance_status NOT NULL,
  check_in time(0),
  check_out time(0),
  note text CHECK (note IS NULL OR length(note) <= 500),
  recorded_by_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recorded_by_name text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  CHECK (check_in IS NULL OR check_out IS NULL OR check_out > check_in),
  CHECK (status = 'PRESENT' OR (check_in IS NULL AND check_out IS NULL)),
  UNIQUE(employee_id, date)
);
CREATE INDEX attendance_date_status_idx ON attendance(date, status);

CREATE TABLE leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  leave_type text NOT NULL CHECK (length(btrim(leave_type)) BETWEEN 1 AND 80),
  from_date date NOT NULL,
  to_date date NOT NULL,
  days integer NOT NULL CHECK (days > 0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  status leave_request_status NOT NULL DEFAULT 'SUBMITTED',
  submitted_by_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  submitted_by_name text NOT NULL,
  decided_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_by_name text,
  decision_note text CHECK (decision_note IS NULL OR length(decision_note) <= 500),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  CHECK (from_date <= to_date)
);
CREATE INDEX leave_requests_employee_dates_idx ON leave_requests(employee_id, from_date, to_date);
CREATE INDEX leave_requests_status_date_idx ON leave_requests(status, from_date);

CREATE TABLE hr_settings (
  id integer PRIMARY KEY CHECK (id = 1),
  leave_types jsonb NOT NULL,
  updated_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by_name text,
  updated_at timestamptz(3) NOT NULL DEFAULT now()
);
INSERT INTO hr_settings (id, leave_types) VALUES (1, '[{"key":"annual","label":"Annual leave","paid":true,"annualEntitlementDays":18,"active":true},{"key":"sick","label":"Sick leave","paid":true,"annualEntitlementDays":10,"active":true},{"key":"unpaid","label":"Unpaid leave","paid":false,"annualEntitlementDays":0,"active":true}]'::jsonb);
