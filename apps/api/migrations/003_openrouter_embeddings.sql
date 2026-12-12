-- Embeddings move from a local model (bge-small-en-v1.5, 384 dimensions) to baai/bge-m3 through
-- OpenRouter (1024 dimensions), paid for with each user's own key.
--
-- Vectors from the two models cannot be compared, so every passage is dropped and every live
-- version is queued to be indexed again from its stored file. Until a document is re-indexed
-- its search finds nothing (answers say so), and it never mixes vectors from two models.

-- When a version waiting to retry (OpenRouter busy) may be claimed again.
ALTER TABLE document_versions ADD COLUMN not_before timestamptz;

DELETE FROM chunks;
DROP INDEX chunks_embedding_idx;
ALTER TABLE chunks ALTER COLUMN embedding TYPE vector(1024);
CREATE INDEX chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);

-- The live version keeps its file (only replaced versions lose theirs), so it can be re-read.
-- It stays current while it is re-indexed, and keeps its summary.
UPDATE document_versions v
   SET status = 'queued', attempts = 0, locked_at = NULL, error = NULL
  FROM documents d
 WHERE d.current_version_id = v.id AND v.storage_key IS NOT NULL;

-- Indexing needs the user's key: versions of users without one wait until a key is saved.
-- Versions waiting out a retry delay are skipped until it passes.
CREATE OR REPLACE FUNCTION claim_next_version() RETURNS TABLE (version_id uuid, user_id uuid)
  LANGUAGE sql SECURITY DEFINER SET search_path = public
  AS $$
    UPDATE document_versions v
       SET status = 'processing', attempts = v.attempts + 1, locked_at = now(), not_before = NULL
     WHERE v.id = (
       SELECT dv.id FROM document_versions dv JOIN users u ON u.id = dv.user_id
        WHERE u.api_key_enc IS NOT NULL
          AND ((dv.status = 'queued' AND (dv.not_before IS NULL OR dv.not_before <= now()))
            OR (dv.status = 'processing' AND dv.locked_at < now() - interval '15 minutes' AND dv.attempts < 3))
        ORDER BY dv.created_at
        FOR UPDATE OF dv SKIP LOCKED
        LIMIT 1)
    RETURNING v.id, v.user_id
  $$;
