-- Row-level security for the delivery tables of RG-005 (ADR 0004). Each is
-- readable and writable only inside its own organization's context, and both
-- the USING and WITH CHECK clauses name the organization, so a row cannot be
-- moved to another organization by an update. FORCE applies the policies to the
-- table owner as well, unless that role is a superuser, which bypasses row-level
-- security (the runtime role is not one). The composite foreign keys of the previous migration
-- keep references inside one organization even though foreign-key checks do not
-- go through row-level security.
ALTER TABLE initiatives ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE initiatives FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY initiatives_select ON initiatives FOR SELECT
	USING (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY initiatives_insert ON initiatives FOR INSERT
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY initiatives_update ON initiatives FOR UPDATE
	USING (organization_id = app_organization_id())
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY initiatives_delete ON initiatives FOR DELETE
	USING (organization_id = app_organization_id());
--> statement-breakpoint
ALTER TABLE workstreams ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE workstreams FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workstreams_select ON workstreams FOR SELECT
	USING (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY workstreams_insert ON workstreams FOR INSERT
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY workstreams_update ON workstreams FOR UPDATE
	USING (organization_id = app_organization_id())
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY workstreams_delete ON workstreams FOR DELETE
	USING (organization_id = app_organization_id());
