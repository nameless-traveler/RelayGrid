-- Row-level security, privileges, and a stamp for the audit trail (ADR 0004).
-- It is forced and fails closed like the other tenant-owned tables, and the
-- composite foreign key of the previous migration keeps an actor inside the
-- organization. These guard against bugs in the API, not against a caller who
-- writes SQL: whoever can set the context can claim to be any user in it.
ALTER TABLE activity_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE activity_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY activity_events_select ON activity_events FOR SELECT
	USING (organization_id = app_organization_id());
--> statement-breakpoint
-- The actor must be an active membership of the user the context names, in the
-- same organization.
CREATE POLICY activity_events_insert ON activity_events FOR INSERT
	WITH CHECK (
		organization_id = app_organization_id()
		AND EXISTS (
			SELECT 1 FROM memberships m
			WHERE m.id = activity_events.actor_membership_id
				AND m.organization_id = activity_events.organization_id
				AND m.user_id = app_user_id()
				AND m.removed_at IS NULL
		)
	);
--> statement-breakpoint
-- Default privileges give the runtime role every operation on new tables; take
-- back the ones that would let it rewrite history ("append-only", DATA_MODEL.md).
-- This is a privilege, so the migration owner can still change rows.
REVOKE UPDATE, DELETE, TRUNCATE ON activity_events FROM relaygrid_app;
--> statement-breakpoint
-- The database, not the caller, chooses an event's id and time. Events are
-- never pruned, so a caller-chosen time would pin an event to the top of the
-- feed or backdate it forever, and a duplicate id would reveal an event in
-- another organization.
CREATE FUNCTION activity_events_stamp() RETURNS trigger
	LANGUAGE plpgsql
	AS $$
BEGIN
	NEW.id := gen_random_uuid();
	NEW.created_at := now();
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER activity_events_stamp BEFORE INSERT ON activity_events
	FOR EACH ROW EXECUTE FUNCTION activity_events_stamp();
