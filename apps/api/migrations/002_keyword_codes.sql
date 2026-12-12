-- Product and clause codes such as "SKU-4447" were indexed as the single token "-4447", so a
-- search for "4447" missed them. Index hyphenated and slashed codes as their parts.
ALTER TABLE chunks DROP COLUMN tsv;
ALTER TABLE chunks ADD COLUMN tsv tsvector
  GENERATED ALWAYS AS (to_tsvector('english', translate(search_text, '-/', '  '))) STORED;
CREATE INDEX chunks_tsv_idx ON chunks USING gin (tsv);
