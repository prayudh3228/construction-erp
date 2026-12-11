-- The manual-journals migration appended a second Director to the starting journal policy,
-- because that policy already existed at the same effective date. Remove only that exact demo
-- row; any company-edited policy or other approval history is left alone.
DELETE FROM "approval_levels" AS duplicate
USING "approval_policy_versions" AS policy
WHERE duplicate."version_id" = policy."id"
  AND policy."subject" = 'journal'
  AND policy."effective_from" = DATE '2026-04-01'
  AND policy."note" = 'Demo manual journal limits; verify with the company before go-live.'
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
