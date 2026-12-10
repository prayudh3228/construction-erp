CREATE TABLE "project_closure_settings" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "checklist" JSONB NOT NULL,
  "updated_by_id" UUID,
  "updated_by_name" TEXT,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "project_closure_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_closure_settings_singleton" CHECK ("id" = 1)
);
