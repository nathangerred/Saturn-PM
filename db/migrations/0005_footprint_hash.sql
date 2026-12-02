-- Recompute population only when a storm's footprint actually changes.
ALTER TABLE storms ADD COLUMN footprint_hash text;
