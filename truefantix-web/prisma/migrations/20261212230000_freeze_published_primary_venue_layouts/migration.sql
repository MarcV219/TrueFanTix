-- Published layout versions are source records for immutable event snapshots.
-- Drafts remain editable through their existing authoring flow; any material
-- change after publication must be represented by a new versioned draft.
CREATE FUNCTION prevent_published_primary_venue_layout_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'Published or archived PrimaryVenueLayout rows are immutable';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD."status" IN ('PUBLISHED', 'ARCHIVED') AND (
    NEW."organizerId" IS DISTINCT FROM OLD."organizerId"
    OR NEW."name" IS DISTINCT FROM OLD."name"
    OR NEW."version" IS DISTINCT FROM OLD."version"
    OR NEW."configurationJson" IS DISTINCT FROM OLD."configurationJson"
    OR NEW."configurationHash" IS DISTINCT FROM OLD."configurationHash"
    OR NEW."publishedAt" IS DISTINCT FROM OLD."publishedAt"
  ) THEN
    RAISE EXCEPTION 'Published PrimaryVenueLayout configuration is immutable; create a new versioned draft';
  END IF;

  IF OLD."status" = 'PUBLISHED' AND NEW."status" NOT IN ('PUBLISHED', 'ARCHIVED') THEN
    RAISE EXCEPTION 'Published PrimaryVenueLayout can only remain published or be archived';
  END IF;

  IF OLD."status" = 'ARCHIVED' AND NEW."status" <> 'ARCHIVED' THEN
    RAISE EXCEPTION 'Archived PrimaryVenueLayout cannot change lifecycle state';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PrimaryVenueLayout_published_immutable"
  BEFORE UPDATE OR DELETE ON "PrimaryVenueLayout"
  FOR EACH ROW EXECUTE FUNCTION prevent_published_primary_venue_layout_mutation();
