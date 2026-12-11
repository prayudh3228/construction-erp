CREATE TABLE tally_ledger_mappings (
  account_id uuid PRIMARY KEY REFERENCES journal_accounts(id) ON DELETE RESTRICT,
  ledger_name text NOT NULL UNIQUE CHECK (length(btrim(ledger_name)) BETWEEN 1 AND 120),
  active boolean NOT NULL DEFAULT true,
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_by_id uuid,
  updated_by_name text
);

CREATE TABLE tally_opening_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name text NOT NULL CHECK (length(source_name) BETWEEN 1 AND 200),
  source_reference text NOT NULL UNIQUE CHECK (length(btrim(source_reference)) BETWEEN 1 AND 120),
  as_of_date date NOT NULL,
  row_count integer NOT NULL CHECK (row_count > 0),
  imported_by_id uuid,
  imported_by_name text,
  created_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE TABLE tally_opening_balance_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL REFERENCES tally_opening_imports(id) ON DELETE RESTRICT,
  account_id uuid NOT NULL REFERENCES journal_accounts(id) ON DELETE RESTRICT,
  debit_paise bigint NOT NULL DEFAULT 0 CHECK (debit_paise >= 0),
  credit_paise bigint NOT NULL DEFAULT 0 CHECK (credit_paise >= 0),
  CHECK ((debit_paise > 0) <> (credit_paise > 0)),
  UNIQUE(import_id, account_id)
);

CREATE TABLE tally_export_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_date date NOT NULL,
  to_date date NOT NULL,
  journal_count integer NOT NULL CHECK (journal_count > 0),
  xml text NOT NULL,
  csv text NOT NULL,
  created_by_id uuid,
  created_by_name text,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  CHECK (from_date <= to_date)
);
CREATE TABLE tally_exported_journals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES tally_export_batches(id) ON DELETE RESTRICT,
  journal_id uuid NOT NULL UNIQUE REFERENCES manual_journals(id) ON DELETE RESTRICT
);

CREATE FUNCTION tally_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'Tally imports and export batches are immutable' USING ERRCODE = 'check_violation'; END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER tally_opening_imports_immutable BEFORE UPDATE OR DELETE ON tally_opening_imports FOR EACH ROW EXECUTE FUNCTION tally_immutable();
CREATE TRIGGER tally_opening_rows_immutable BEFORE UPDATE OR DELETE ON tally_opening_balance_rows FOR EACH ROW EXECUTE FUNCTION tally_immutable();
CREATE TRIGGER tally_export_batches_immutable BEFORE UPDATE OR DELETE ON tally_export_batches FOR EACH ROW EXECUTE FUNCTION tally_immutable();
CREATE TRIGGER tally_exported_journals_immutable BEFORE UPDATE OR DELETE ON tally_exported_journals FOR EACH ROW EXECUTE FUNCTION tally_immutable();

INSERT INTO tally_ledger_mappings (account_id, ledger_name)
SELECT id, name FROM journal_accounts
ON CONFLICT (account_id) DO NOTHING;
