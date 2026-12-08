-- CreateEnum
CREATE TYPE "schedule_task_kind" AS ENUM ('TASK', 'MILESTONE');

-- CreateTable
CREATE TABLE "schedule_tasks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "block_id" UUID,
    "position" INTEGER NOT NULL,
    "kind" "schedule_task_kind" NOT NULL,
    "name" TEXT NOT NULL,
    "notes" TEXT,
    "planned_start" DATE NOT NULL,
    "planned_finish" DATE NOT NULL,
    "forecast_finish" DATE NOT NULL,
    "actual_start" DATE,
    "actual_finish" DATE,
    "percent_complete" SMALLINT NOT NULL DEFAULT 0,
    "delay_reason" TEXT,
    "delay_note" TEXT,
    "baseline_version" INTEGER,
    "last_progress_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "schedule_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_updates" (
    "seq" BIGSERIAL NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "task_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "percent_before" SMALLINT NOT NULL,
    "percent_after" SMALLINT NOT NULL,
    "forecast_before" DATE NOT NULL,
    "forecast_after" DATE NOT NULL,
    "planned_finish_before" DATE NOT NULL,
    "planned_finish_after" DATE NOT NULL,
    "actual_start" DATE,
    "actual_finish" DATE,
    "delay_reason" TEXT,
    "delay_note" TEXT,
    "note" TEXT,
    "by_id" UUID,
    "by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schedule_updates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_baselines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "project_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "reason" TEXT,
    "task_count" INTEGER NOT NULL,
    "schedule_finish" DATE,
    "set_by_id" UUID,
    "set_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schedule_baselines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "delay_reasons" TEXT[],
    "due_soon_days" INTEGER NOT NULL,
    "stale_days" INTEGER NOT NULL,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "schedule_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "schedule_updates_seq_key" ON "schedule_updates"("seq");

-- CreateIndex
CREATE INDEX "schedule_tasks_project_id_position_idx" ON "schedule_tasks"("project_id", "position");

-- CreateIndex
CREATE INDEX "schedule_tasks_block_id_idx" ON "schedule_tasks"("block_id");

-- CreateIndex
CREATE INDEX "schedule_updates_task_id_created_at_idx" ON "schedule_updates"("task_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "schedule_baselines_project_id_version_key" ON "schedule_baselines"("project_id", "version");

-- AddForeignKey
ALTER TABLE "schedule_tasks" ADD CONSTRAINT "schedule_tasks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_tasks" ADD CONSTRAINT "schedule_tasks_block_id_fkey" FOREIGN KEY ("block_id") REFERENCES "project_blocks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_updates" ADD CONSTRAINT "schedule_updates_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "schedule_tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_baselines" ADD CONSTRAINT "schedule_baselines_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Rules the database keeps, whatever the application does.

ALTER TABLE "schedule_tasks"
  ADD CONSTRAINT "schedule_tasks_position_check" CHECK ("position" >= 1),
  ADD CONSTRAINT "schedule_tasks_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 200),
  ADD CONSTRAINT "schedule_tasks_percent_check" CHECK ("percent_complete" BETWEEN 0 AND 100),
  ADD CONSTRAINT "schedule_tasks_planned_check" CHECK ("planned_finish" >= "planned_start"),
  ADD CONSTRAINT "schedule_tasks_milestone_check" CHECK (
    "kind" = 'TASK' OR ("planned_start" = "planned_finish"
      AND "percent_complete" IN (0, 100)
      AND "actual_start" IS NOT DISTINCT FROM "actual_finish")),
  ADD CONSTRAINT "schedule_tasks_done_check" CHECK (("actual_finish" IS NOT NULL) = ("percent_complete" = 100)),
  ADD CONSTRAINT "schedule_tasks_started_check" CHECK (
    "actual_start" IS NOT NULL OR ("percent_complete" = 0 AND "actual_finish" IS NULL)),
  ADD CONSTRAINT "schedule_tasks_actual_order_check" CHECK (
    "actual_finish" IS NULL OR "actual_finish" >= "actual_start"),
  ADD CONSTRAINT "schedule_tasks_forecast_check" CHECK (
    "actual_finish" IS NULL OR "forecast_finish" = "actual_finish"),
  -- A delay reason exactly when the task finishes (or will finish) after its planned finish.
  ADD CONSTRAINT "schedule_tasks_delay_check" CHECK (
    (COALESCE("actual_finish", "forecast_finish") > "planned_finish") = ("delay_reason" IS NOT NULL)
    AND ("delay_reason" IS NOT NULL OR "delay_note" IS NULL)),
  ADD CONSTRAINT "schedule_tasks_baseline_check" CHECK ("baseline_version" IS NULL OR "baseline_version" >= 1);

-- A task stays in its project and keeps its kind. Once it is in a baseline its planned dates (and
-- the baseline it belongs to) change only while a new baseline is being set: the service sets
-- erp.schedule_baseline = 'on' for that transaction only. A task in a baseline is never deleted.
CREATE FUNCTION "schedule_tasks_guard"() RETURNS trigger AS $$
DECLARE
  rebaselining boolean := COALESCE(current_setting('erp.schedule_baseline', true), '') = 'on';
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."baseline_version" IS NOT NULL THEN
      RAISE EXCEPTION 'A task in a schedule baseline cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."project_id" <> OLD."project_id" OR NEW."kind" <> OLD."kind" THEN
    RAISE EXCEPTION 'A schedule task cannot move to another project or change its kind' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT rebaselining AND (
       NEW."baseline_version" IS DISTINCT FROM OLD."baseline_version"
       OR (OLD."baseline_version" IS NOT NULL AND (
         NEW."planned_start" <> OLD."planned_start" OR NEW."planned_finish" <> OLD."planned_finish"))) THEN
    RAISE EXCEPTION 'The planned dates of a task in a baseline change only with a new baseline' USING ERRCODE = 'check_violation';
  END IF;
  IF rebaselining AND OLD."baseline_version" IS NOT NULL
     AND (NEW."baseline_version" IS NULL OR NEW."baseline_version" < OLD."baseline_version") THEN
    RAISE EXCEPTION 'A task cannot leave its baseline' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "schedule_tasks_guard"
  BEFORE UPDATE OR DELETE ON "schedule_tasks"
  FOR EACH ROW EXECUTE FUNCTION "schedule_tasks_guard"();

ALTER TABLE "schedule_updates"
  ADD CONSTRAINT "schedule_updates_kind_check" CHECK ("kind" IN ('progress', 'baseline')),
  ADD CONSTRAINT "schedule_updates_percent_check" CHECK (
    "percent_before" BETWEEN 0 AND 100 AND "percent_after" BETWEEN 0 AND 100);

ALTER TABLE "schedule_baselines"
  ADD CONSTRAINT "schedule_baselines_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "schedule_baselines_count_check" CHECK ("task_count" >= 0),
  ADD CONSTRAINT "schedule_baselines_reason_check" CHECK ("version" = 1 OR length(btrim("reason")) >= 1);

-- History and baselines are append-only.
CREATE FUNCTION "schedule_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "schedule_updates_append_only"
  BEFORE UPDATE OR DELETE ON "schedule_updates"
  FOR EACH ROW EXECUTE FUNCTION "schedule_append_only"();
CREATE TRIGGER "schedule_baselines_append_only"
  BEFORE UPDATE OR DELETE ON "schedule_baselines"
  FOR EACH ROW EXECUTE FUNCTION "schedule_append_only"();

ALTER TABLE "schedule_settings"
  ADD CONSTRAINT "schedule_settings_one_row" CHECK ("id" = 1),
  ADD CONSTRAINT "schedule_settings_days_check" CHECK (
    "due_soon_days" BETWEEN 1 AND 90 AND "stale_days" BETWEEN 1 AND 90),
  ADD CONSTRAINT "schedule_settings_reasons_check" CHECK (cardinality("delay_reasons") BETWEEN 1 AND 30);

-- Starting values (verify with the company before go-live).
INSERT INTO "schedule_settings" ("id", "delay_reasons", "due_soon_days", "stale_days", "updated_at")
VALUES (1, ARRAY[
  'Client decision or change', 'Drawings or design not ready', 'Material not delivered',
  'Labour shortage', 'Rain or weather', 'Statutory approval pending', 'Payment delay',
  'Subcontractor delay', 'Site condition', 'Other'], 7, 14, CURRENT_TIMESTAMP);
