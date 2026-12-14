-- Inventory source rows must come from the venue layout captured by the event
-- snapshot. Composite foreign keys alone cannot express this cross-table rule.
CREATE FUNCTION require_primary_event_seat_inventory_source_layout() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "PrimaryEventLayoutSnapshot" snapshot
    JOIN "PrimaryVenueSeat" seat
      ON seat.id = NEW."venueSeatId"
     AND seat."organizerId" = NEW."organizerId"
     AND seat."layoutId" = snapshot."venueLayoutId"
    WHERE snapshot.id = NEW."layoutSnapshotId"
      AND snapshot."organizerId" = NEW."organizerId"
      AND snapshot."eventId" = NEW."eventId"
  ) THEN
    RAISE EXCEPTION 'PrimaryEventSeatInventory source seat must belong to the event layout snapshot';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PrimaryEventSeatInventory_source_layout_bound"
  BEFORE INSERT OR UPDATE ON "PrimaryEventSeatInventory"
  FOR EACH ROW EXECUTE FUNCTION require_primary_event_seat_inventory_source_layout();

CREATE FUNCTION require_primary_event_ga_zone_inventory_source_layout() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "PrimaryEventLayoutSnapshot" snapshot
    JOIN "PrimaryVenueGaZone" zone
      ON zone.id = NEW."venueGaZoneId"
     AND zone."organizerId" = NEW."organizerId"
     AND zone."layoutId" = snapshot."venueLayoutId"
    WHERE snapshot.id = NEW."layoutSnapshotId"
      AND snapshot."organizerId" = NEW."organizerId"
      AND snapshot."eventId" = NEW."eventId"
  ) THEN
    RAISE EXCEPTION 'PrimaryEventGaZoneInventory source zone must belong to the event layout snapshot';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PrimaryEventGaZoneInventory_source_layout_bound"
  BEFORE INSERT OR UPDATE ON "PrimaryEventGaZoneInventory"
  FOR EACH ROW EXECUTE FUNCTION require_primary_event_ga_zone_inventory_source_layout();
