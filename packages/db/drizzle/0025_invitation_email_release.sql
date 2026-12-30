-- Takes back the count of an email of the current user that was not sent.
CREATE FUNCTION release_invitation_email(address text) RETURNS void
	LANGUAGE sql
	SECURITY DEFINER
	SET search_path = pg_catalog, public, pg_temp
	AS $$
	DELETE FROM public.invitation_emails WHERE id = (
		SELECT id FROM public.invitation_emails
		WHERE sender_user_id = public.app_user_id() AND address_hash = address
		ORDER BY sent_at DESC, id DESC
		LIMIT 1
		FOR UPDATE SKIP LOCKED
	)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION release_invitation_email(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION release_invitation_email(text) TO relaygrid_app;
