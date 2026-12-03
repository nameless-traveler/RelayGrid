-- Runtime role for the API and worker (ADR 0004). It does not own the tables
-- and cannot bypass row-level security. Migrations keep running as the owner.
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'relaygrid_app') THEN
		CREATE ROLE relaygrid_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
	END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO relaygrid_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO relaygrid_app;
--> statement-breakpoint
-- Tables created by later migrations get the same grants.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO relaygrid_app;
--> statement-breakpoint
-- Never deleted (ADR 0006): memberships are deactivated, and identity rows have
-- no delete flow.
REVOKE DELETE ON users, organizations, memberships FROM relaygrid_app;
