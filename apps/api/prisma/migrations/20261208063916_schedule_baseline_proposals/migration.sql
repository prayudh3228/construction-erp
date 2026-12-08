-- CreateEnum
CREATE TYPE "baseline_proposal_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- AlterTable
ALTER TABLE "schedule_baselines" ADD COLUMN     "proposed_by_name" TEXT;

-- CreateTable
CREATE TABLE "schedule_baseline_proposals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "status" "baseline_proposal_status" NOT NULL DEFAULT 'PENDING',
    "base_version" INTEGER NOT NULL,
    "reason" TEXT,
    "proposed_by_id" UUID,
    "proposed_by_name" TEXT NOT NULL,
    "proposed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_id" UUID,
    "decided_by_name" TEXT,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" TEXT,
    "baseline_version" INTEGER,

    CONSTRAINT "schedule_baseline_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "schedule_baseline_proposals_project_id_proposed_at_idx" ON "schedule_baseline_proposals"("project_id", "proposed_at");

-- AddForeignKey
ALTER TABLE "schedule_baseline_proposals" ADD CONSTRAINT "schedule_baseline_proposals_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Rules the database keeps (Q11: a senior planner or project manager proposes a schedule
-- baseline; the Director approves it).

CREATE UNIQUE INDEX "schedule_baseline_proposals_one_pending" ON "schedule_baseline_proposals" ("project_id") WHERE "status" = 'PENDING';

ALTER TABLE "schedule_baseline_proposals"
  ADD CONSTRAINT "schedule_baseline_proposals_base_check" CHECK ("base_version" >= 0),
  ADD CONSTRAINT "schedule_baseline_proposals_reason_check" CHECK ("base_version" = 0 OR length(btrim("reason")) >= 1),
  ADD CONSTRAINT "schedule_baseline_proposals_decided_check" CHECK (
    ("status" = 'PENDING') = ("decided_at" IS NULL)
    AND ("status" = 'APPROVED') = ("baseline_version" IS NOT NULL)
    AND ("status" <> 'REJECTED' OR length(btrim("decision_note")) >= 1));

-- A pending proposal is decided once; a decided one never changes; nothing is deleted.
CREATE FUNCTION "schedule_baseline_proposals_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Baseline proposals are kept on record' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'A decided baseline proposal cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."project_id" <> OLD."project_id" OR NEW."base_version" <> OLD."base_version"
     OR NEW."reason" IS DISTINCT FROM OLD."reason"
     OR NEW."proposed_by_id" IS DISTINCT FROM OLD."proposed_by_id" THEN
    RAISE EXCEPTION 'A baseline proposal cannot be rewritten' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "schedule_baseline_proposals_guard"
  BEFORE UPDATE OR DELETE ON "schedule_baseline_proposals"
  FOR EACH ROW EXECUTE FUNCTION "schedule_baseline_proposals_guard"();

-- New built-in roles and the new permission module, generated from
-- packages/shared/src/access/default-roles.ts (verify with the company, Q5).
INSERT INTO "roles" ("key", "name", "description", "system", "all_projects", "requires_mfa", "updated_at") VALUES
  ('senior_planner', 'Senior planner', 'Planning, plus proposing schedule baselines for the Director to approve.', true, false, false, CURRENT_TIMESTAMP),
  ('project_manager', 'Project manager', 'Runs assigned projects: Planning, plus proposing schedule baselines and reading site stock, hire and attendance.', true, false, false, CURRENT_TIMESTAMP);

INSERT INTO "role_permissions" ("role_key", "module", "action") VALUES
  ('senior_planner', 'projects', 'view'),
  ('senior_planner', 'projects', 'create'),
  ('senior_planner', 'projects', 'edit'),
  ('senior_planner', 'projects', 'export'),
  ('senior_planner', 'cost_codes', 'view'),
  ('senior_planner', 'cost_codes', 'create'),
  ('senior_planner', 'cost_codes', 'edit'),
  ('senior_planner', 'cost_codes', 'delete'),
  ('senior_planner', 'cost_codes', 'export'),
  ('senior_planner', 'documents', 'view'),
  ('senior_planner', 'documents', 'create'),
  ('senior_planner', 'documents', 'edit'),
  ('senior_planner', 'documents', 'delete'),
  ('senior_planner', 'documents', 'export'),
  ('senior_planner', 'estimates', 'view'),
  ('senior_planner', 'estimates', 'create'),
  ('senior_planner', 'estimates', 'edit'),
  ('senior_planner', 'estimates', 'delete'),
  ('senior_planner', 'estimates', 'export'),
  ('senior_planner', 'tender_pricing', 'view'),
  ('senior_planner', 'tender_pricing', 'create'),
  ('senior_planner', 'tender_pricing', 'edit'),
  ('senior_planner', 'tender_pricing', 'export'),
  ('senior_planner', 'schedule', 'view'),
  ('senior_planner', 'schedule', 'create'),
  ('senior_planner', 'schedule', 'edit'),
  ('senior_planner', 'schedule', 'delete'),
  ('senior_planner', 'schedule', 'export'),
  ('senior_planner', 'schedule_baseline', 'view'),
  ('senior_planner', 'schedule_baseline', 'create'),
  ('senior_planner', 'indents', 'view'),
  ('senior_planner', 'indents', 'approve'),
  ('senior_planner', 'site_reports', 'view'),
  ('senior_planner', 'site_reports', 'export'),
  ('senior_planner', 'quality', 'view'),
  ('senior_planner', 'safety', 'view'),
  ('project_manager', 'projects', 'view'),
  ('project_manager', 'projects', 'create'),
  ('project_manager', 'projects', 'edit'),
  ('project_manager', 'projects', 'export'),
  ('project_manager', 'cost_codes', 'view'),
  ('project_manager', 'cost_codes', 'create'),
  ('project_manager', 'cost_codes', 'edit'),
  ('project_manager', 'cost_codes', 'delete'),
  ('project_manager', 'cost_codes', 'export'),
  ('project_manager', 'documents', 'view'),
  ('project_manager', 'documents', 'create'),
  ('project_manager', 'documents', 'edit'),
  ('project_manager', 'documents', 'delete'),
  ('project_manager', 'documents', 'export'),
  ('project_manager', 'estimates', 'view'),
  ('project_manager', 'estimates', 'create'),
  ('project_manager', 'estimates', 'edit'),
  ('project_manager', 'estimates', 'delete'),
  ('project_manager', 'estimates', 'export'),
  ('project_manager', 'tender_pricing', 'view'),
  ('project_manager', 'tender_pricing', 'create'),
  ('project_manager', 'tender_pricing', 'edit'),
  ('project_manager', 'tender_pricing', 'export'),
  ('project_manager', 'schedule', 'view'),
  ('project_manager', 'schedule', 'create'),
  ('project_manager', 'schedule', 'edit'),
  ('project_manager', 'schedule', 'delete'),
  ('project_manager', 'schedule', 'export'),
  ('project_manager', 'schedule_baseline', 'view'),
  ('project_manager', 'schedule_baseline', 'create'),
  ('project_manager', 'indents', 'view'),
  ('project_manager', 'indents', 'approve'),
  ('project_manager', 'site_reports', 'view'),
  ('project_manager', 'site_reports', 'export'),
  ('project_manager', 'quality', 'view'),
  ('project_manager', 'safety', 'view'),
  ('project_manager', 'stock', 'view'),
  ('project_manager', 'hire', 'view'),
  ('project_manager', 'attendance', 'view'),
  ('director', 'schedule_baseline', 'view'),
  ('planning', 'schedule_baseline', 'view')
ON CONFLICT DO NOTHING;

