CREATE TABLE mobile_sync_mutations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT, client_mutation_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('check_in','check_out')), result jsonb NOT NULL, created_at timestamptz(3) NOT NULL DEFAULT now(), UNIQUE(user_id,client_mutation_id)
);
ALTER TABLE attendance ADD COLUMN project_id uuid REFERENCES projects(id) ON DELETE RESTRICT;
CREATE INDEX attendance_project_date_idx ON attendance(project_id,date);
CREATE INDEX mobile_sync_mutations_created_idx ON mobile_sync_mutations(created_at);
