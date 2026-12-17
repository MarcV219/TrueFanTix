-- A published layout is a versioned source for immutable event snapshots. Its
-- canonical section/row/seat/GA-zone tree must therefore freeze with the
-- layout record; edits require a new DRAFT layout version.
CREATE FUNCTION prevent_published_primary_venue_layout_child_mutation() RETURNS trigger AS $$
DECLARE
  layout_id TEXT;
  organizer_id TEXT;
  layout_status "PrimaryVenueLayoutStatus";
BEGIN
  IF TG_OP = 'DELETE' THEN
    layout_id := OLD."layoutId";
    organizer_id := OLD."organizerId";
  ELSE
    layout_id := NEW."layoutId";
    organizer_id := NEW."organizerId";
  END IF;

  SELECT "status" INTO layout_status
  FROM "PrimaryVenueLayout"
  WHERE "id" = layout_id AND "organizerId" = organizer_id;

  IF layout_status IS NOT NULL AND layout_status <> 'DRAFT' THEN
    RAISE EXCEPTION 'Published or archived PrimaryVenueLayout child records are immutable; create a new versioned draft';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PrimaryVenueSection_published_layout_immutable"
  BEFORE INSERT OR UPDATE OR DELETE ON "PrimaryVenueSection"
  FOR EACH ROW EXECUTE FUNCTION prevent_published_primary_venue_layout_child_mutation();

CREATE TRIGGER "PrimaryVenueRow_published_layout_immutable"
  BEFORE INSERT OR UPDATE OR DELETE ON "PrimaryVenueRow"
  FOR EACH ROW EXECUTE FUNCTION prevent_published_primary_venue_layout_child_mutation();

CREATE TRIGGER "PrimaryVenueSeat_published_layout_immutable"
  BEFORE INSERT OR UPDATE OR DELETE ON "PrimaryVenueSeat"
  FOR EACH ROW EXECUTE FUNCTION prevent_published_primary_venue_layout_child_mutation();

CREATE TRIGGER "PrimaryVenueGaZone_published_layout_immutable"
  BEFORE INSERT OR UPDATE OR DELETE ON "PrimaryVenueGaZone"
  FOR EACH ROW EXECUTE FUNCTION prevent_published_primary_venue_layout_child_mutation();
