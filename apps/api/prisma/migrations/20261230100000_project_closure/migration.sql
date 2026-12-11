CREATE TYPE "project_closure_status" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'RETURNED');
CREATE TABLE "project_closures" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "project_id" UUID NOT NULL,
  "status" "project_closure_status" NOT NULL DEFAULT 'DRAFT',
  "items" JSONB NOT NULL,
  "note" TEXT NOT NULL DEFAULT '',
  "requested_by_id" UUID,
  "requested_by_name" TEXT,
  "approved_by_id" UUID,
  "approved_by_name" TEXT,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_closures_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_closures_project_id_key" UNIQUE ("project_id")
);
ALTER TABLE "project_closures" ADD CONSTRAINT "project_closures_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "project_closure_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'project_closure_cannot_be_deleted' USING ERRCODE = '23514';
  END IF;
  IF OLD."status" = 'APPROVED' THEN
    RAISE EXCEPTION 'approved_project_closure_is_immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."status" <> OLD."status" AND NOT (
    (OLD."status" = 'DRAFT' AND NEW."status" = 'SUBMITTED') OR
    (OLD."status" = 'RETURNED' AND NEW."status" = 'DRAFT') OR
    (OLD."status" = 'SUBMITTED' AND NEW."status" IN ('APPROVED', 'RETURNED'))
  ) THEN
    RAISE EXCEPTION 'invalid_project_closure_transition' USING ERRCODE = '23514';
  END IF;
  IF NEW."status" = 'SUBMITTED' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW."items") AS item WHERE item->>'complete' <> 'true'
  ) THEN
    RAISE EXCEPTION 'project_closure_items_incomplete' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "project_closure_guard" BEFORE UPDATE OR DELETE ON "project_closures" FOR EACH ROW EXECUTE FUNCTION "project_closure_guard"();

CREATE FUNCTION "project_completion_requires_closure"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'COMPLETED' AND OLD."status" <> 'COMPLETED' AND NOT EXISTS (
    SELECT 1 FROM "project_closures" WHERE "project_id" = NEW."id" AND "status" = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'project_closure_approval_required' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "project_completion_requires_closure" BEFORE UPDATE OF "status" ON "projects" FOR EACH ROW EXECUTE FUNCTION "project_completion_requires_closure"();
