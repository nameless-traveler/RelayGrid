ALTER TABLE "notification_preferences" ADD COLUMN "email" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
GRANT UPDATE (email) ON notification_preferences TO relaygrid_app;
--> statement-breakpoint
-- To email a notification the worker reads it back: it acts for one
-- organization and no user. Every API request names its user.
CREATE POLICY notification_deliveries_worker_select ON notification_deliveries FOR SELECT
	USING (organization_id = app_organization_id() AND app_user_id() IS NULL);
