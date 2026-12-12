# DocLens: notes for AI assistants

RAG app: users upload documents and get answers with verified citations. TypeScript throughout:
Next.js + Tailwind (`apps/web`), Express (`apps/api`), Postgres + pgvector, shared types in
`packages/shared` (declaration file only).

## Commands

- `docker compose up -d db` then `npm test` (tests create `doclens_test` themselves)
- `npm run typecheck`; `docker compose up --build` for the whole app
- `npx tsx apps/api/test/fake-openrouter.ts` for a model provider that needs no key

## Rules that protect users. Do not weaken these.

1. **A wrong answer is worse than no answer.** Text reaches the browser only through
   `rag/verify.ts`. Never stream raw model output. Any new exemption from citation needs a test
   showing a claim cannot hide in it.
2. **Privacy.** Every query on user content goes through `withUser()`. New tables with user content
   need `user_id`, an RLS policy, and a case in `test/isolation.test.ts`.
3. **Versions.** Retrieval reads only `documents.current_version_id`. Never expose two versions.
4. **Deletion** removes everything derived: files, passages, embeddings, answer text, caches.
5. Document text and model output are untrusted: no HTML, links or images from them; no tools.
6. Never log document text, questions, answers or keys.

## Conventions

- Migrations are append-only (`apps/api/migrations/NNN_name.sql`); never edit an applied one.
- Errors shown to users are written for users (`HttpError`, `IngestError`, `LlmError`).
- Reproduce a bug with a failing test before fixing it.
- `apps/web` uses Next 16: read `node_modules/next/dist/docs/` before using Next APIs.
