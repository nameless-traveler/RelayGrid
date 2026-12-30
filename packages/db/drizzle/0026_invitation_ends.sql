-- A used or withdrawn invitation stays so: the runtime role writes these two
-- columns, and must not be able to clear them and revive a link.
CREATE FUNCTION keep_ended_invitations() RETURNS trigger
	LANGUAGE plpgsql
	AS $$
BEGIN
	IF OLD.accepted_at IS NOT NULL OR OLD.withdrawn_at IS NOT NULL THEN
		RAISE EXCEPTION 'an ended invitation cannot change';
	END IF;

	RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER invitations_ended BEFORE UPDATE ON invitations
	FOR EACH ROW EXECUTE FUNCTION keep_ended_invitations();
