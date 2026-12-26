CREATE TABLE "notification_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"outbox_event_id" bigint NOT NULL,
	"channel" text NOT NULL,
	"event_type" text NOT NULL,
	"reason" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"delivered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_deliveries_once" UNIQUE("outbox_event_id","membership_id","channel"),
	CONSTRAINT "notification_deliveries_channel_valid" CHECK ("notification_deliveries"."channel" in ('in_app', 'email')),
	CONSTRAINT "notification_deliveries_reason_valid" CHECK ("notification_deliveries"."reason" in ('assigned', 'owner', 'blocker_finished')),
	CONSTRAINT "notification_deliveries_subject_valid" CHECK ("notification_deliveries"."subject_type" in ('checkpoint', 'readiness_check', 'decision'))
);
--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_membership_fk" FOREIGN KEY ("organization_id","membership_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_deliveries_member_idx" ON "notification_deliveries" USING btree ("organization_id","membership_id","delivered_at");