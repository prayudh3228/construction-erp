-- Aligns the Phase 13 to 34 approval defaults with the starting policies in
-- packages/shared/src/settings/approvals.ts (DEFAULT_APPROVAL_POLICIES) and the default role grants
-- in packages/shared/src/access/default-roles.ts. Demo defaults: verify with the company before go-live.
-- Only untouched demo rows are changed; anything an Admin edited is left alone.

-- 1. Q14 (owner, 10-12-2026): Purchase approves POs. The starting version (1 April 2026) still named
--    the Director; switch it while it is the untouched single Director level, and drop the separate
--    10 December version if no order has used it yet.
UPDATE "approval_levels" AS l
SET "role_key" = 'purchase'
FROM "approval_policy_versions" AS v
WHERE l."version_id" = v."id"
  AND v."subject" = 'purchase_order'
  AND v."effective_from" = DATE '2026-04-01'
  AND l."position" = 0
  AND l."role_key" = 'director'
  AND l."up_to_paise" IS NULL
  AND (SELECT count(*) FROM "approval_levels" x WHERE x."version_id" = v."id") = 1;

DELETE FROM "approval_levels" AS l
USING "approval_policy_versions" AS v
WHERE l."version_id" = v."id"
  AND v."subject" = 'purchase_order'
  AND v."effective_from" = DATE '2026-12-10'
  AND v."note" LIKE 'Demo default: Purchase approves POs%'
  AND NOT EXISTS (SELECT 1 FROM "purchase_orders" p WHERE p."approval_policy_id" = v."id");
DELETE FROM "approval_policy_versions" AS v
WHERE v."subject" = 'purchase_order'
  AND v."effective_from" = DATE '2026-12-10'
  AND v."note" LIKE 'Demo default: Purchase approves POs%'
  AND NOT EXISTS (SELECT 1 FROM "approval_levels" l WHERE l."version_id" = v."id")
  AND NOT EXISTS (SELECT 1 FROM "purchase_orders" p WHERE p."approval_policy_id" = v."id");

-- 2. Hire agreements get a starting version on 1 April 2026 like every other subject
--    (Stores up to ₹5,00,000, then Director), replacing the unused 10 December copy.
DELETE FROM "approval_levels" AS l
USING "approval_policy_versions" AS v
WHERE l."version_id" = v."id"
  AND v."subject" = 'hire_agreement'
  AND v."effective_from" = DATE '2026-12-10'
  AND v."note" LIKE 'Demo limits: Stores up to%'
  AND NOT EXISTS (SELECT 1 FROM "hire_agreements" h WHERE h."approval_policy_id" = v."id");
DELETE FROM "approval_policy_versions" AS v
WHERE v."subject" = 'hire_agreement'
  AND v."effective_from" = DATE '2026-12-10'
  AND v."note" LIKE 'Demo limits: Stores up to%'
  AND NOT EXISTS (SELECT 1 FROM "approval_levels" l WHERE l."version_id" = v."id")
  AND NOT EXISTS (SELECT 1 FROM "hire_agreements" h WHERE h."approval_policy_id" = v."id");

INSERT INTO "approval_policy_versions" ("subject", "effective_from", "mode", "self_approval", "note", "updated_at")
VALUES ('hire_agreement', DATE '2026-04-01', 'single', false,
  'Starting limits (demo defaults): verify with the company before go-live.', CURRENT_TIMESTAMP)
ON CONFLICT ("subject", "effective_from") DO NOTHING;
INSERT INTO "approval_levels" ("version_id", "position", "role_key", "up_to_paise")
SELECT v."id", l.position, l.role_key, l.up_to
FROM "approval_policy_versions" v,
  (VALUES (0, 'stores', 50000000::BIGINT), (1, 'director', NULL::BIGINT)) AS l(position, role_key, up_to)
WHERE v."subject" = 'hire_agreement' AND v."effective_from" = DATE '2026-04-01'
  AND NOT EXISTS (SELECT 1 FROM "approval_levels" x WHERE x."version_id" = v."id");

-- 3. The manual-journals migration added a second Director to the starting journal policy
--    (the earlier fix looked for a different note). Remove that exact duplicate.
DELETE FROM "approval_levels" AS duplicate
USING "approval_policy_versions" AS policy
WHERE duplicate."version_id" = policy."id"
  AND policy."subject" = 'journal'
  AND policy."effective_from" = DATE '2026-04-01'
  AND duplicate."position" = 2
  AND duplicate."role_key" = 'director'
  AND duplicate."up_to_paise" IS NULL
  AND EXISTS (
    SELECT 1 FROM "approval_levels" AS existing
    WHERE existing."version_id" = policy."id"
      AND existing."position" = 1
      AND existing."role_key" = 'director'
      AND existing."up_to_paise" IS NULL
  );

-- 4. Default grants that the approvals above need (added only when absent).
INSERT INTO "role_permissions" ("role_key", "module", "action") VALUES
  ('purchase', 'purchase_orders', 'approve'),
  ('stores', 'hire', 'approve')
ON CONFLICT DO NOTHING;
