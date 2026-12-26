-- Notifications (RG-009) and the relay's own role (ADR 0008).
ALTER TABLE notification_deliveries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notification_deliveries FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A member reads their own notifications and nobody else's, whatever their
-- role. The rule is here too because a notification says what concerns a person.
CREATE POLICY notification_deliveries_select ON notification_deliveries FOR SELECT
	USING (
		organization_id = app_organization_id()
		AND EXISTS (
			SELECT 1 FROM memberships m
			WHERE m.id = notification_deliveries.membership_id
				AND m.organization_id = notification_deliveries.organization_id
				AND m.user_id = app_user_id()
				AND m.removed_at IS NULL
		)
	);
--> statement-breakpoint
-- Only the worker creates them: it acts for an organization and for no user,
-- while every API request names its user.
CREATE POLICY notification_deliveries_insert ON notification_deliveries FOR INSERT
	WITH CHECK (organization_id = app_organization_id() AND app_user_id() IS NULL);
--> statement-breakpoint
REVOKE UPDATE, DELETE ON notification_deliveries FROM relaygrid_app;
--> statement-breakpoint
-- The relay reads events across organizations, marks them delivered, and
-- deletes old ones. It has no privilege on any other table. Its password is set
-- outside migrations, like the runtime role's.
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'relaygrid_relay') THEN
		CREATE ROLE relaygrid_relay LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
	END IF;
EXCEPTION
	-- Roles belong to the server: another database may be creating it just now.
	WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO relaygrid_relay;
--> statement-breakpoint
GRANT SELECT, DELETE ON outbox_events TO relaygrid_relay;
--> statement-breakpoint
GRANT UPDATE (delivered_at) ON outbox_events TO relaygrid_relay;
--> statement-breakpoint
CREATE POLICY outbox_events_relay_select ON outbox_events FOR SELECT TO relaygrid_relay
	USING (true);
--> statement-breakpoint
-- Only a pending event can be claimed or changed, and only to delivered now:
-- an earlier time would let the relay delete it at once.
CREATE POLICY outbox_events_relay_update ON outbox_events FOR UPDATE TO relaygrid_relay
	USING (delivered_at IS NULL)
	WITH CHECK (delivered_at = now());
--> statement-breakpoint
CREATE POLICY outbox_events_relay_delete ON outbox_events FOR DELETE TO relaygrid_relay
	USING (delivered_at < now() - interval '14 days');
--> statement-breakpoint
-- Events from before there was a relay are history, not news: without this the
-- first run would notify members of everything that ever happened.
ALTER TABLE outbox_events NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE outbox_events SET delivered_at = now() WHERE delivered_at IS NULL;
--> statement-breakpoint
ALTER TABLE outbox_events FORCE ROW LEVEL SECURITY;
