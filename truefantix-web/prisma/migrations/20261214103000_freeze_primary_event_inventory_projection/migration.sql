-- Event inventory is a materialized projection of one immutable layout snapshot.
-- Lifecycle fields remain mutable; source identity and rendered geometry do not.
CREATE FUNCTION prevent_primary_event_seat_inventory_projection_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'PrimaryEventSeatInventory rows cannot be deleted after materialization';
  END IF;

  IF ROW(
    NEW."organizerId", NEW."eventId", NEW."layoutSnapshotId", NEW."venueSeatId", NEW."priceTierId",
    NEW."sectionCode", NEW."rowCode", NEW."seatCode", NEW.label, NEW.accessibility,
    NEW."companionAllowed", NEW."isAisle", NEW."obstructedView", NEW."createdAt"
  ) IS DISTINCT FROM ROW(
    OLD."organizerId", OLD."eventId", OLD."layoutSnapshotId", OLD."venueSeatId", OLD."priceTierId",
    OLD."sectionCode", OLD."rowCode", OLD."seatCode", OLD.label, OLD.accessibility,
    OLD."companionAllowed", OLD."isAisle", OLD."obstructedView", OLD."createdAt"
  ) THEN
    RAISE EXCEPTION 'PrimaryEventSeatInventory projection fields are immutable once materialized';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PrimaryEventSeatInventory_projection_immutable"
  BEFORE UPDATE OR DELETE ON "PrimaryEventSeatInventory"
  FOR EACH ROW EXECUTE FUNCTION prevent_primary_event_seat_inventory_projection_mutation();

CREATE FUNCTION prevent_primary_event_ga_zone_inventory_projection_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'PrimaryEventGaZoneInventory rows cannot be deleted after materialization';
  END IF;

  IF ROW(
    NEW."organizerId", NEW."eventId", NEW."layoutSnapshotId", NEW."venueGaZoneId", NEW."priceTierId",
    NEW."sectionCode", NEW."zoneCode", NEW.capacity, NEW."createdAt"
  ) IS DISTINCT FROM ROW(
    OLD."organizerId", OLD."eventId", OLD."layoutSnapshotId", OLD."venueGaZoneId", OLD."priceTierId",
    OLD."sectionCode", OLD."zoneCode", OLD.capacity, OLD."createdAt"
  ) THEN
    RAISE EXCEPTION 'PrimaryEventGaZoneInventory projection fields are immutable once materialized';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PrimaryEventGaZoneInventory_projection_immutable"
  BEFORE UPDATE OR DELETE ON "PrimaryEventGaZoneInventory"
  FOR EACH ROW EXECUTE FUNCTION prevent_primary_event_ga_zone_inventory_projection_mutation();
