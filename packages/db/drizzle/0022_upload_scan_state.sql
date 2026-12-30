ALTER TABLE "attachments" ADD COLUMN "pending_object_key" text;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "refused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_one_state" CHECK (num_nonnulls("attachments"."uploaded_at", "attachments"."pending_object_key", "attachments"."refused_at") <= 1);