-- The inbox (RG-009): a member marks their own notifications read and chooses
-- which ones they want. Nobody else reads or writes either, whatever their role.
GRANT UPDATE (read_at) ON notification_deliveries TO relaygrid_app;
--> statement-breakpoint
CREATE POLICY notification_deliveries_update ON notification_deliveries FOR UPDATE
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
ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE notification_preferences FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The worker (an organization and no user) reads them to leave out what a
-- member turned off.
CREATE POLICY notification_preferences_select ON notification_preferences FOR SELECT
	USING (
		organization_id = app_organization_id()
		AND (
			app_user_id() IS NULL
			OR EXISTS (
				SELECT 1 FROM memberships m
				WHERE m.id = notification_preferences.membership_id
					AND m.organization_id = notification_preferences.organization_id
					AND m.user_id = app_user_id()
					AND m.removed_at IS NULL
			)
		)
	);
--> statement-breakpoint
CREATE POLICY notification_preferences_insert ON notification_preferences FOR INSERT
	WITH CHECK (
		organization_id = app_organization_id()
		AND EXISTS (
			SELECT 1 FROM memberships m
			WHERE m.id = notification_preferences.membership_id
				AND m.organization_id = notification_preferences.organization_id
				AND m.user_id = app_user_id()
				AND m.removed_at IS NULL
		)
	);
--> statement-breakpoint
CREATE POLICY notification_preferences_update ON notification_preferences FOR UPDATE
	USING (
		organization_id = app_organization_id()
		AND EXISTS (
			SELECT 1 FROM memberships m
			WHERE m.id = notification_preferences.membership_id
				AND m.organization_id = notification_preferences.organization_id
				AND m.user_id = app_user_id()
				AND m.removed_at IS NULL
		)
	);
--> statement-breakpoint
REVOKE UPDATE, DELETE ON notification_preferences FROM relaygrid_app;
--> statement-breakpoint
GRANT UPDATE (assigned, owner, blocker_finished, updated_at) ON notification_preferences TO relaygrid_app;
