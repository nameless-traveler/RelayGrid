-- Row-level security for the readiness checks and decision records of RG-007
-- (ADR 0004), the same policies as the checkpoints of RG-006: each table is
-- readable and writable only inside its own organization's context, both the
-- USING and WITH CHECK clauses name the organization so an update cannot move a
-- row to another organization, and FORCE applies the policies to the table
-- owner as well. The composite foreign keys of the previous migration keep
-- references inside one organization. The runtime role keeps the default
-- SELECT, INSERT, UPDATE, and DELETE: both records are edited and deleted.
ALTER TABLE readiness_checks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE readiness_checks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY readiness_checks_select ON readiness_checks FOR SELECT
	USING (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY readiness_checks_insert ON readiness_checks FOR INSERT
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY readiness_checks_update ON readiness_checks FOR UPDATE
	USING (organization_id = app_organization_id())
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY readiness_checks_delete ON readiness_checks FOR DELETE
	USING (organization_id = app_organization_id());
--> statement-breakpoint
ALTER TABLE decision_records ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE decision_records FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY decision_records_select ON decision_records FOR SELECT
	USING (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY decision_records_insert ON decision_records FOR INSERT
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY decision_records_update ON decision_records FOR UPDATE
	USING (organization_id = app_organization_id())
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY decision_records_delete ON decision_records FOR DELETE
	USING (organization_id = app_organization_id());
