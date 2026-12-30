-- Invitations (RG-011). Their rows are readable and writable inside their own
-- organization's context (ADR 0004). A person who is not a member yet can also
-- read the one invitation whose token they hold: the API sets
-- app.invitation_token_hash for that lookup, and knows nothing else then.
CREATE FUNCTION app_invitation_token_hash() RETURNS text
	LANGUAGE sql STABLE
	AS $$ SELECT nullif(current_setting('app.invitation_token_hash', true), '') $$;
--> statement-breakpoint
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE invitations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY invitations_select ON invitations FOR SELECT
	USING (
		organization_id = app_organization_id()
		OR token_hash = app_invitation_token_hash()
	);
--> statement-breakpoint
CREATE POLICY invitations_insert ON invitations FOR INSERT
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
CREATE POLICY invitations_update ON invitations FOR UPDATE
	USING (organization_id = app_organization_id())
	WITH CHECK (organization_id = app_organization_id());
--> statement-breakpoint
-- An invitation is never deleted, and only its end can be written: the address,
-- role, token, and expiry stay as they were made.
REVOKE UPDATE, DELETE ON invitations FROM relaygrid_app;
--> statement-breakpoint
GRANT UPDATE (accepted_at, withdrawn_at, updated_at) ON invitations TO relaygrid_app;
--> statement-breakpoint
-- The email log is shared by all organizations, so the runtime role reaches it
-- only through this function.
REVOKE ALL ON invitation_emails FROM relaygrid_app;
--> statement-breakpoint
-- Counts one invitation email of the current user to an address (its hash), or
-- refuses: 'sender' or 'address' names the limit of the last day that is
-- reached. The count is part of the caller's transaction, so an email that was
-- not sent is not counted, and the locks make concurrent calls take turns.
CREATE FUNCTION claim_invitation_email(
	address text,
	per_sender integer,
	per_address integer
) RETURNS text
	LANGUAGE plpgsql
	SECURITY DEFINER
	SET search_path = pg_catalog, public, pg_temp
	AS $$
DECLARE
	sender uuid := public.app_user_id();
BEGIN
	IF sender IS NULL THEN
		RAISE EXCEPTION 'claim_invitation_email needs a user';
	END IF;

	PERFORM pg_advisory_xact_lock(hashtextextended('invitation_email.sender:' || sender::text, 0));
	PERFORM pg_advisory_xact_lock(hashtextextended('invitation_email.address:' || address, 0));

	DELETE FROM public.invitation_emails WHERE id IN (
		SELECT id FROM public.invitation_emails
		WHERE sent_at <= now() - interval '1 day'
		FOR UPDATE SKIP LOCKED
	);

	IF (
		SELECT count(*) FROM public.invitation_emails
		WHERE sender_user_id = sender AND sent_at > now() - interval '1 day'
	) >= per_sender THEN
		RETURN 'sender';
	END IF;

	IF (
		SELECT count(*) FROM public.invitation_emails
		WHERE address_hash = address AND sent_at > now() - interval '1 day'
	) >= per_address THEN
		RETURN 'address';
	END IF;

	INSERT INTO public.invitation_emails (sender_user_id, address_hash)
	VALUES (sender, address);

	RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION claim_invitation_email(text, integer, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION claim_invitation_email(text, integer, integer) TO relaygrid_app;
