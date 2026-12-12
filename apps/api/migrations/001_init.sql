-- Schema for DocLens.
--
-- Two roles are involved (created by docker/postgres/init.sh, or by hand on a hosted Postgres):
--   doclens_owner  owns the tables and runs migrations.
--   doclens_app    the API and worker connect as this role. It does not own the tables, so
--                  row-level security applies to every query it makes.
--
-- Every table holding a user's documents, or anything derived from them, carries user_id and
-- a policy that only shows rows whose user_id matches the app.user_id setting of the current
-- transaction. If the setting is missing, no rows match: the default is to show nothing.

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          citext NOT NULL UNIQUE,
  password_hash  text NOT NULL,
  api_key_enc    text,          -- the user's OpenRouter key, AES-256-GCM encrypted
  api_key_last4  text,
  chat_model     text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash  text PRIMARY KEY,  -- sha256 of the cookie value; the raw token is never stored
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE documents (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title                text NOT NULL,
  current_version_id   uuid,  -- the only version retrieval reads from
  summary              text,
  topics               jsonb NOT NULL DEFAULT '[]',
  suggested_questions  jsonb NOT NULL DEFAULT '[]',
  summary_status       text NOT NULL DEFAULT 'none'
                       CHECK (summary_status IN ('none', 'pending', 'running', 'ready', 'failed')),
  summary_locked_at    timestamptz,
  flags                jsonb NOT NULL DEFAULT '[]',
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documents_user_idx ON documents(user_id);

CREATE TABLE document_versions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id  uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version_no   int NOT NULL,
  filename     text NOT NULL,
  mime_type    text NOT NULL,
  size_bytes   bigint NOT NULL,
  sha256       text NOT NULL,
  storage_key  text,  -- path of the uploaded file; null once the file is removed
  status       text NOT NULL DEFAULT 'queued'
               CHECK (status IN ('queued', 'processing', 'ready', 'failed', 'superseded')),
  error        text,
  page_count   int,
  chunk_count  int,
  warnings     jsonb NOT NULL DEFAULT '[]',
  attempts     int NOT NULL DEFAULT 0,
  locked_at    timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  ready_at     timestamptz,
  UNIQUE (document_id, version_no)
);
CREATE INDEX document_versions_queue_idx ON document_versions(created_at) WHERE status IN ('queued', 'processing');

ALTER TABLE documents
  ADD CONSTRAINT documents_current_version_fk
  FOREIGN KEY (current_version_id) REFERENCES document_versions(id) ON DELETE SET NULL;

CREATE TABLE chunks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id  uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version_id   uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  ordinal      int NOT NULL,
  page_start   int,
  page_end     int,
  section      text,
  kind         text NOT NULL CHECK (kind IN ('text', 'table')),
  content      text NOT NULL,       -- what the model and the user see
  search_text  text NOT NULL,       -- content plus a header (title, section); embedded and keyword-indexed
  tsv          tsvector GENERATED ALWAYS AS (to_tsvector('english', search_text)) STORED,
  embedding    vector(384) NOT NULL
);
CREATE INDEX chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX chunks_tsv_idx ON chunks USING gin (tsv);
CREATE INDEX chunks_version_idx ON chunks(version_id);
CREATE INDEX chunks_user_idx ON chunks(user_id);

CREATE TABLE conversations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversations_user_idx ON conversations(user_id, updated_at DESC);

CREATE TABLE messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role             text NOT NULL CHECK (role IN ('user', 'assistant')),
  content          text NOT NULL,
  verdict          text CHECK (verdict IN ('verified', 'partial', 'unverified', 'not_found', 'error', 'redacted')),
  issues           jsonb NOT NULL DEFAULT '[]',
  model            text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation_idx ON messages(conversation_id, created_at);

-- Which passage each [n] in an answer points to. chunk_id goes NULL when the passage is removed
-- (its version was superseded); document_id goes NULL when the document is deleted, although
-- deleting a document also redacts every answer that cited it (see documents service).
CREATE TABLE message_citations (
  message_id      uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  n               int NOT NULL,
  chunk_id        uuid REFERENCES chunks(id) ON DELETE SET NULL,
  document_id     uuid REFERENCES documents(id) ON DELETE SET NULL,
  version_id      uuid REFERENCES document_versions(id) ON DELETE SET NULL,
  document_title  text NOT NULL,
  version_no      int NOT NULL,
  page_start      int,
  page_end        int,
  PRIMARY KEY (message_id, n)
);
CREATE INDEX message_citations_document_idx ON message_citations(document_id);
CREATE INDEX message_citations_chunk_idx ON message_citations(chunk_id);

-- Row-level security -----------------------------------------------------------------------

CREATE FUNCTION app_user_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['documents', 'document_versions', 'chunks', 'conversations', 'messages', 'message_citations']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id())', t);
  END LOOP;
END $$;

-- Worker entry points ----------------------------------------------------------------------
-- The worker has to find queued work across all users before it knows whose work it is.
-- These SECURITY DEFINER functions run as the table owner (which RLS does not restrict) and
-- return only the ids the worker needs; everything after that runs under the user's own id.

CREATE FUNCTION claim_next_version() RETURNS TABLE (version_id uuid, user_id uuid)
  LANGUAGE sql SECURITY DEFINER SET search_path = public
  AS $$
    UPDATE document_versions v
       SET status = 'processing', attempts = v.attempts + 1, locked_at = now()
     WHERE v.id = (
       SELECT id FROM document_versions
        WHERE (status = 'queued')
           OR (status = 'processing' AND locked_at < now() - interval '15 minutes' AND attempts < 3)
        ORDER BY created_at
        FOR UPDATE SKIP LOCKED
        LIMIT 1)
    RETURNING v.id, v.user_id
  $$;

CREATE FUNCTION fail_stuck_versions() RETURNS int
  LANGUAGE sql SECURITY DEFINER SET search_path = public
  AS $$
    WITH failed AS (
      UPDATE document_versions
         SET status = 'failed', error = 'Processing did not finish after 3 attempts.'
       WHERE status = 'processing' AND locked_at < now() - interval '15 minutes' AND attempts >= 3
      RETURNING 1)
    SELECT count(*)::int FROM failed
  $$;

CREATE FUNCTION claim_next_summary() RETURNS TABLE (document_id uuid, user_id uuid)
  LANGUAGE sql SECURITY DEFINER SET search_path = public
  AS $$
    UPDATE documents d
       SET summary_status = 'running', summary_locked_at = now()
     WHERE d.id = (
       SELECT id FROM documents
        WHERE summary_status = 'pending'
           OR (summary_status = 'running' AND summary_locked_at < now() - interval '10 minutes')
        ORDER BY updated_at
        FOR UPDATE SKIP LOCKED
        LIMIT 1)
    RETURNING d.id, d.user_id
  $$;

-- Every storage key still referenced, so the worker can delete files nothing points to.
CREATE FUNCTION referenced_storage_keys() RETURNS SETOF text
  LANGUAGE sql SECURITY DEFINER SET search_path = public
  AS $$ SELECT storage_key FROM document_versions WHERE storage_key IS NOT NULL $$;

REVOKE ALL ON FUNCTION claim_next_version(), fail_stuck_versions(), claim_next_summary(), referenced_storage_keys() FROM PUBLIC;

-- Runtime role ------------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO doclens_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  users, sessions, documents, document_versions, chunks, conversations, messages, message_citations
  TO doclens_app;
GRANT EXECUTE ON FUNCTION app_user_id(), claim_next_version(), fail_stuck_versions(), claim_next_summary(), referenced_storage_keys() TO doclens_app;
