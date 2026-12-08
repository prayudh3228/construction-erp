-- CreateTable
CREATE TABLE "materials" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "materials_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "materials_category_name_idx" ON "materials"("category", "name");


-- ---------------------------------------------------------------------------------------------
-- Material list (Q12): names are unique ignoring case and spacing; name, unit and category are
-- never blank. The starting list is FAKE demo data, loaded by seed 0013-demo-materials.
CREATE UNIQUE INDEX "materials_name_key_unique" ON "materials" (lower(regexp_replace(btrim("name"), '\s+', ' ', 'g')));
ALTER TABLE "materials"
  ADD CONSTRAINT "materials_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 300),
  ADD CONSTRAINT "materials_unit_check" CHECK (length(btrim("unit")) BETWEEN 1 AND 20),
  ADD CONSTRAINT "materials_category_check" CHECK (length(btrim("category")) BETWEEN 1 AND 80);

-- Q12 (Prayudh, 08-12-2026): senior planners and project managers approve indents too. Add them
-- to the starting indent limits (DEFAULT_APPROVAL_POLICIES in packages/shared): Planning up to
-- ₹5,00,000, Senior planner up to ₹10,00,000, Project manager up to ₹25,00,000, then the
-- Director. Demo defaults: verify with the company before go-live. Only a starting version that
-- nobody has changed (still Planning ₹5,00,000 then the Director) is updated.
UPDATE "approval_levels" SET "position" = 3
WHERE "position" = 1 AND "version_id" IN (
    SELECT pv."id" FROM "approval_policy_versions" pv
    WHERE pv."subject" = 'indent' AND pv."effective_from" = DATE '2026-04-01'
      AND (SELECT count(*) FROM "approval_levels" l WHERE l."version_id" = pv."id") = 2
      AND EXISTS (SELECT 1 FROM "approval_levels" l WHERE l."version_id" = pv."id" AND l."position" = 0 AND l."role_key" = 'planning' AND l."up_to_paise" = 50000000)
      AND EXISTS (SELECT 1 FROM "approval_levels" l WHERE l."version_id" = pv."id" AND l."position" = 1 AND l."role_key" = 'director' AND l."up_to_paise" IS NULL));

INSERT INTO "approval_levels" ("version_id", "position", "role_key", "up_to_paise")
SELECT pv."id", l.position, l.role_key, l.up_to
FROM "approval_policy_versions" pv, (VALUES
    (1, 'senior_planner', 100000000::BIGINT),
    (2, 'project_manager', 250000000::BIGINT)
) AS l(position, role_key, up_to)
WHERE pv."subject" = 'indent' AND pv."effective_from" = DATE '2026-04-01'
  AND (SELECT count(*) FROM "approval_levels" x WHERE x."version_id" = pv."id") = 2
  AND EXISTS (SELECT 1 FROM "approval_levels" x WHERE x."version_id" = pv."id" AND x."position" = 3 AND x."role_key" = 'director');
