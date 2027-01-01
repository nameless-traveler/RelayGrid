-- A delete of a check or a decision compares the record's `updated_at` with the
-- times of its history (`unchangedSince`). Both were `now()`, which is when a
-- transaction began: one that began first and wrote second moved the time back,
-- so a delete missed a change or was refused for ever. The database now sets
-- both, once the row is locked, and still lets no caller choose them.
CREATE FUNCTION stamp_record_change() RETURNS trigger
	LANGUAGE plpgsql
	AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		NEW.updated_at := now();
	ELSE
		-- At least a millisecond on, which is all that a client is told.
		NEW.updated_at := greatest(clock_timestamp(), OLD.updated_at + interval '1 millisecond');
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER readiness_checks_change_time BEFORE INSERT OR UPDATE ON readiness_checks
	FOR EACH ROW EXECUTE FUNCTION stamp_record_change();
--> statement-breakpoint
CREATE TRIGGER decision_records_change_time BEFORE INSERT OR UPDATE ON decision_records
	FOR EACH ROW EXECUTE FUNCTION stamp_record_change();
--> statement-breakpoint
-- A history row of a check or a decision takes the record's time when this
-- transaction changed it. A record that is gone or untouched gives the clock, so
-- naming an old record cannot date a row back. The search path keeps a
-- temporary table or type from standing in for a real one.
CREATE OR REPLACE FUNCTION activity_events_stamp() RETURNS trigger
	LANGUAGE plpgsql
	SET search_path = pg_catalog, public, pg_temp
	AS $$
DECLARE
	changed timestamptz;
BEGIN
	NEW.id := gen_random_uuid();
	IF NEW.subject_type = 'readiness_check' THEN
		SELECT updated_at INTO changed FROM readiness_checks
			WHERE organization_id = NEW.organization_id AND id = NEW.subject_id;
	ELSIF NEW.subject_type = 'decision' THEN
		SELECT updated_at INTO changed FROM decision_records
			WHERE organization_id = NEW.organization_id AND id = NEW.subject_id;
	ELSE
		NEW.created_at := now();
		RETURN NEW;
	END IF;
	NEW.created_at := CASE WHEN changed >= now() THEN changed ELSE clock_timestamp() END;
	RETURN NEW;
END;
$$;
