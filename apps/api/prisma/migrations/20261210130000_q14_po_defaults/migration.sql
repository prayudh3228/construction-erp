-- Q14 (owner, 10-12-2026): Purchase managers approve POs under Admin-editable limits.
-- Start a new dated approval version; old POs keep the Director policy that applied at submission.
WITH v AS (
  INSERT INTO "approval_policy_versions" ("subject", "effective_from", "mode", "self_approval", "note", "updated_at")
  VALUES ('purchase_order', DATE '2026-12-10', 'single', false,
    'Demo default: Purchase approves POs; Admin can edit dated limits. Verify with the company before go-live.', CURRENT_TIMESTAMP)
  RETURNING "id"
)
INSERT INTO "approval_levels" ("version_id", "position", "role_key", "up_to_paise")
SELECT v."id", 0, 'purchase', NULL::BIGINT FROM v;
