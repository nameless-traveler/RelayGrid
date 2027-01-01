-- A delete of a check or a decision compares the record's `updated_at` with the
-- times of its history (`unchangedSince`). Both were `now()`, which is when a
-- transaction began: one that began first and wrote second moved the time back,
-- so a delete missed a change or was refused for ever. The history row of a
-- check or a decision now takes the record's own time, set once the row is
-- locked, and the row of its deletion the clock's. The database still chooses.
CREATE OR REPLACE FUNCTION activity_events_stamp() RETURNS trigger
	LANGUAGE plpgsql
	AS $$
BEGIN
	NEW.id := gen_random_uuid();
	NEW.created_at := CASE NEW.subject_type
		WHEN 'readiness_check' THEN coalesce(
			(SELECT updated_at FROM readiness_checks
				WHERE organization_id = NEW.organization_id AND id = NEW.subject_id),
			clock_timestamp())
		WHEN 'decision' THEN coalesce(
			(SELECT updated_at FROM decision_records
				WHERE organization_id = NEW.organization_id AND id = NEW.subject_id),
			clock_timestamp())
		ELSE now()
	END;
	RETURN NEW;
END;
$$;
