-- Phase 29: Site users may upload project photos from the mobile capture queue.
-- Keep administrator-edited role matrices intact; add only the new default grant when absent.
INSERT INTO "role_permissions" ("role_key", "module", "action") VALUES
  ('site', 'documents', 'create')
ON CONFLICT DO NOTHING;
