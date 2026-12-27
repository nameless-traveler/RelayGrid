CREATE TABLE "attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"checkpoint_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"uploaded_by_membership_id" uuid NOT NULL,
	"uploaded_at" timestamp with time zone,
	"object_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attachments_confirmed_has_object" CHECK (("attachments"."uploaded_at" is null) = ("attachments"."object_key" is null)),
	CONSTRAINT "attachments_file_name_valid" CHECK (char_length("attachments"."file_name") <= 200 and "attachments"."file_name" ~ '[^[:space:]]'),
	CONSTRAINT "attachments_content_type_valid" CHECK ("attachments"."content_type" in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain', 'text/csv', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')),
	CONSTRAINT "attachments_size_valid" CHECK ("attachments"."size_bytes" between 1 and 10485760)
);
--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_checkpoint_fk" FOREIGN KEY ("organization_id","checkpoint_id") REFERENCES "public"."checkpoints"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploader_membership_fk" FOREIGN KEY ("organization_id","uploaded_by_membership_id") REFERENCES "public"."memberships"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachments_checkpoint_idx" ON "attachments" USING btree ("organization_id","checkpoint_id");