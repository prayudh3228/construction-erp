-- Local demo bootstrap only. Production deployments must provision credentials through their
-- secret manager and apply equivalent grants as the database owner.
CREATE ROLE erp_runtime LOGIN PASSWORD 'erp_runtime_demo_only';
GRANT CONNECT ON DATABASE erp_dev TO erp_runtime;
GRANT USAGE ON SCHEMA public TO erp_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO erp_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO erp_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE erp IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO erp_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE erp IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO erp_runtime;
