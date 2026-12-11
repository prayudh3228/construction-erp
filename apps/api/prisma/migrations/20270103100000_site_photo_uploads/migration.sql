-- Q15 (owner, 11-12-2026): Site may upload phone photos but not record intakes, add folders or
-- import BOQs. Phase 29 had granted Site documents create for the uploads; replace it with the
-- new `site_photos` module (view, create), as in packages/shared/src/access/default-roles.ts.
-- The Director, like every business module, gets view.
DELETE FROM "role_permissions"
WHERE "role_key" = 'site' AND "module" = 'documents' AND "action" = 'create';

INSERT INTO "role_permissions" ("role_key", "module", "action") VALUES
  ('site', 'site_photos', 'view'),
  ('site', 'site_photos', 'create'),
  ('director', 'site_photos', 'view')
ON CONFLICT DO NOTHING;
