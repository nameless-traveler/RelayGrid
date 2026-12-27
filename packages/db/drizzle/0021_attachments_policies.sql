-- Row-level security for the attachments of RG-010 (ADR 0004), the same
-- policies as the other delivery records: readable and writable only inside its
-- own organization's context, and FORCE applies them to the table owner too.
ALTER TABLE attachments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE attachments FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY attachments_select ON attachments FOR SELECT
	USING (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY attachments_insert ON attachments FOR INSERT
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY attachments_update ON attachments FOR UPDATE
	USING (organization_id = app_organization_id())
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY attachments_delete ON attachments FOR DELETE
	USING (organization_id = app_organization_id());
