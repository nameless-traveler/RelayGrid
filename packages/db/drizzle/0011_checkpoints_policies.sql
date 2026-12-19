-- Row-level security for the checkpoint tables of RG-006 (ADR 0004), the same
-- policies as the initiatives and workstreams of RG-005: each table is readable
-- and writable only inside its own organization's context, both the USING and
-- WITH CHECK clauses name the organization so an update cannot move a row to
-- another organization, and FORCE applies the policies to the table owner as
-- well (a superuser still bypasses them; the runtime role is not one). The
-- composite foreign keys of the previous migration keep references inside one
-- organization, which foreign-key checks do not do through row-level security.
ALTER TABLE checkpoints ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE checkpoints FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY checkpoints_select ON checkpoints FOR SELECT
	USING (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY checkpoints_insert ON checkpoints FOR INSERT
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY checkpoints_update ON checkpoints FOR UPDATE
	USING (organization_id = app_organization_id())
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY checkpoints_delete ON checkpoints FOR DELETE
	USING (organization_id = app_organization_id());
--> statement-breakpoint
ALTER TABLE checkpoint_assignees ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE checkpoint_assignees FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY checkpoint_assignees_select ON checkpoint_assignees FOR SELECT
	USING (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY checkpoint_assignees_insert ON checkpoint_assignees FOR INSERT
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY checkpoint_assignees_delete ON checkpoint_assignees FOR DELETE
	USING (organization_id = app_organization_id());
--> statement-breakpoint
ALTER TABLE dependency_edges ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dependency_edges FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY dependency_edges_select ON dependency_edges FOR SELECT
	USING (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY dependency_edges_insert ON dependency_edges FOR INSERT
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY dependency_edges_delete ON dependency_edges FOR DELETE
	USING (organization_id = app_organization_id());
--> statement-breakpoint
-- An assignee row and a dependency edge are inserted and deleted, never
-- changed: an update could point an edge somewhere the cycle check never saw,
-- or an assignment at a member the domain layer never checked. So the runtime
-- role has no UPDATE on them, and they have no update policy. This is a
-- privilege, so a role that bypasses row-level security (a superuser) can still
-- change rows. A migration owner that is not one would see its own UPDATE do
-- nothing, because there is no update policy.
REVOKE UPDATE ON checkpoint_assignees, dependency_edges FROM relaygrid_app;
