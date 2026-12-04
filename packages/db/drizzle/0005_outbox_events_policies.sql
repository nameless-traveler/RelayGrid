-- Outbox events follow the tenant rules of ADR 0004: they can be read and
-- written only inside their own organization's context. An event's actor, when
-- set, must be the user the context names, so one user cannot record an event
-- as another. The API role can only append (ADR 0008); the relay that marks
-- events delivered and deletes old ones gets its own narrow role later.
ALTER TABLE outbox_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE outbox_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY outbox_events_select ON outbox_events FOR SELECT
	USING (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY outbox_events_insert ON outbox_events FOR INSERT
	WITH CHECK (
		organization_id = app_organization_id()
		AND (actor_user_id IS NULL OR actor_user_id = app_user_id())
	);
--> statement-breakpoint
-- Default privileges give the runtime role every operation on new tables; take
-- back the ones that would let it rewrite history.
REVOKE UPDATE, DELETE ON outbox_events FROM relaygrid_app;
