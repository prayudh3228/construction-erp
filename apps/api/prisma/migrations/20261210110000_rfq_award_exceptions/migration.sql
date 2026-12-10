-- Q13 (10-12-2026): awarding an RFQ line to a vendor that is not the lowest needs the Director.
-- New permission module `rfq_award_exceptions` (view, approve), granted to the built-in Director
-- role as in packages/shared/src/access/default-roles.ts (every business module: view, approve).
INSERT INTO "role_permissions" ("role_key", "module", "action") VALUES
  ('director', 'rfq_award_exceptions', 'view'),
  ('director', 'rfq_award_exceptions', 'approve')
ON CONFLICT DO NOTHING;
