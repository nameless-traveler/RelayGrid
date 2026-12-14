CREATE TABLE "activity_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_membership_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activity_events_subject_type_format" CHECK ("activity_events"."subject_type" ~ '^[a-z][a-z0-9_]*$'),
	CONSTRAINT "activity_events_type_format" CHECK ("activity_events"."type" ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
	CONSTRAINT "activity_events_lengths" CHECK (char_length("activity_events"."type") <= 100 and char_length("activity_events"."subject_type") <= 50),
	CONSTRAINT "activity_events_payload_size" CHECK (octet_length("activity_events"."payload"::text) <= 16384),
	CONSTRAINT "activity_events_payload_is_object" CHECK (jsonb_typeof("activity_events"."payload") = 'object')
);
--> statement-breakpoint
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_actor_membership_fk" FOREIGN KEY ("organization_id","actor_membership_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_events_organization_idx" ON "activity_events" USING btree ("organization_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "activity_events_subject_idx" ON "activity_events" USING btree ("organization_id","subject_type","subject_id","created_at" DESC NULLS LAST);