-- Row-level security as defense in depth (ADR 0004). The API sets
-- app.user_id and app.organization_id for each transaction with set_config(...,
-- true). An unset or empty setting yields NULL, so a missing context matches no
-- rows and fails closed. nullif() matters: after a transaction-local set, a
-- connection keeps the setting as an empty string, and '' cannot cast to uuid.
CREATE FUNCTION app_organization_id() RETURNS uuid
	LANGUAGE sql STABLE
	AS $$ SELECT nullif(current_setting('app.organization_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION app_user_id() RETURNS uuid
	LANGUAGE sql STABLE
	AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A user can read their own memberships in every organization, to list them
-- before choosing one. Writes need the organization context, so a user cannot
-- add themselves to an organization they are not already acting in.
CREATE POLICY memberships_select ON memberships FOR SELECT
	USING (organization_id = app_organization_id() OR user_id = app_user_id());
--> statement-breakpoint
CREATE POLICY memberships_insert ON memberships FOR INSERT
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY memberships_update ON memberships FOR UPDATE
	USING (organization_id = app_organization_id())
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- An organization is visible to its active members. Creating one runs in the
-- context of the new organization's id, so the creator can read it back.
CREATE POLICY organizations_select ON organizations FOR SELECT
	USING (
		id = app_organization_id()
		OR EXISTS (
			SELECT 1 FROM memberships m
			WHERE m.organization_id = organizations.id
				AND m.user_id = app_user_id()
				AND m.removed_at IS NULL
		)
	);
--> statement-breakpoint
CREATE POLICY organizations_insert ON organizations FOR INSERT
	WITH CHECK (id = app_organization_id());
--> statement-breakpoint
CREATE POLICY organizations_update ON organizations FOR UPDATE
	USING (id = app_organization_id())
	WITH CHECK (id = app_organization_id());
