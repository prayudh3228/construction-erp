CREATE TABLE "compliance_records" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "area" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "due_date" DATE,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "created_by_id" UUID NOT NULL,
  "created_by_name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "compliance_records_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "compliance_records_area_check" CHECK ("area" IN ('QUALITY', 'SAFETY', 'LEGAL')),
  CONSTRAINT "compliance_records_status_check" CHECK ("status" IN ('OPEN', 'IN_PROGRESS', 'CLOSED'))
);
CREATE INDEX "compliance_records_project_id_area_status_due_date_idx" ON "compliance_records"("project_id", "area", "status", "due_date");
ALTER TABLE "compliance_records" ADD CONSTRAINT "compliance_records_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
