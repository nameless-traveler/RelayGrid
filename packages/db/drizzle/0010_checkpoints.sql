CREATE TABLE "checkpoint_assignees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"checkpoint_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checkpoint_assignees_pair_unique" UNIQUE("organization_id","checkpoint_id","membership_id")
);
--> statement-breakpoint
CREATE TABLE "checkpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"workstream_id" uuid NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'not_started' NOT NULL,
	"due_date" date,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checkpoints_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "checkpoints_title_valid" CHECK (char_length("checkpoints"."title") <= 120 and "checkpoints"."title" ~ '[^[:space:]]'),
	CONSTRAINT "checkpoints_status_valid" CHECK ("checkpoints"."status" in ('not_started', 'in_progress', 'completed', 'cancelled')),
	CONSTRAINT "checkpoints_completed_at_matches_status" CHECK (("checkpoints"."status" = 'completed') = ("checkpoints"."completed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "dependency_edges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"from_checkpoint_id" uuid NOT NULL,
	"to_checkpoint_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dependency_edges_pair_unique" UNIQUE("organization_id","from_checkpoint_id","to_checkpoint_id"),
	CONSTRAINT "dependency_edges_not_self" CHECK ("dependency_edges"."from_checkpoint_id" <> "dependency_edges"."to_checkpoint_id")
);
--> statement-breakpoint
ALTER TABLE "checkpoint_assignees" ADD CONSTRAINT "checkpoint_assignees_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkpoint_assignees" ADD CONSTRAINT "checkpoint_assignees_checkpoint_fk" FOREIGN KEY ("organization_id","checkpoint_id") REFERENCES "public"."checkpoints"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkpoint_assignees" ADD CONSTRAINT "checkpoint_assignees_membership_fk" FOREIGN KEY ("organization_id","membership_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkpoints" ADD CONSTRAINT "checkpoints_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkpoints" ADD CONSTRAINT "checkpoints_workstream_fk" FOREIGN KEY ("organization_id","workstream_id") REFERENCES "public"."workstreams"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dependency_edges" ADD CONSTRAINT "dependency_edges_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dependency_edges" ADD CONSTRAINT "dependency_edges_from_fk" FOREIGN KEY ("organization_id","from_checkpoint_id") REFERENCES "public"."checkpoints"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dependency_edges" ADD CONSTRAINT "dependency_edges_to_fk" FOREIGN KEY ("organization_id","to_checkpoint_id") REFERENCES "public"."checkpoints"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "checkpoint_assignees_membership_idx" ON "checkpoint_assignees" USING btree ("organization_id","membership_id");--> statement-breakpoint
CREATE INDEX "checkpoints_workstream_idx" ON "checkpoints" USING btree ("organization_id","workstream_id");--> statement-breakpoint
CREATE INDEX "dependency_edges_to_idx" ON "dependency_edges" USING btree ("organization_id","to_checkpoint_id");