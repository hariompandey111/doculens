# DocLens: chat with your documents

Upload PDFs, Word files or text, ask questions in plain language, and get answers that link to the
exact passage and page they came from. If your documents do not say, it tells you.

## Run it

You need Docker.

```bash
docker compose up --build
```

Open <http://localhost:3000>, create an account, and add your own **OpenRouter API key** under
Settings. No `.env` file is needed. Documents uploaded before a key is saved wait, and are indexed
once it is.

Sample documents to try are in [apps/api/evals/fixtures](apps/api/evals/fixtures): a two-version
employee handbook, a contract with a fee table and a hidden instruction to AI, a two-page inventory
table and a security policy.

### Tests and eval

```bash
docker compose up -d db      # tests create their own throwaway database here
npm install
npm test                     # no API key needed: uses a fake model provider
```

```bash
# Asks 14 questions of the running app with a real model, and counts wrong answers
# separately from missed ones. PowerShell: $env:OPENROUTER_API_KEY="sk-or-..."
OPENROUTER_API_KEY=sk-or-... npm run eval
```

**Last real-model run (2026-12-12):** the 14 eval questions passed (0 wrong, 0 missed) with the
default model, Gemini 4 Neon, and `baai/bge-m3` embeddings, on the sample documents. Those are
small, clean files written for this project, so this says the pipeline works, not how it does on
messy real documents.

## What users asked for, and what the app does

| Users said | What happens |
|---|---|
| "A wrong answer is worse than no answer, and I need to see where each answer came from." | Every sentence is checked before it is shown (below). Citations open the passage, and the original file at that page. |
| "My documents are private." | Postgres row-level security on every table holding user content, so a forgotten `WHERE` cannot leak rows. Files are served only to their owner. Model requests, embeddings included, go only to providers that do not collect data. |
| "I can't have answers coming from the old one." | A new version replaces the old in one transaction, after it is fully indexed. Old passages are deleted. Old answers are marked out of date and kept out of the model's context. Uploading something that looks like a new version asks whether to replace. |
| "Long PDFs full of tables." | Tables are rebuilt from text positions and never cut mid-row. A table split across chunks or pages repeats its header row. |
| "Half my documents were written by other people." | Each document gets a summary and topics. Text addressed to AI assistants is flagged to the user and removed from what the model sees. |
| "When I delete something, I expect it to be gone." | File, versions, passages and embeddings are deleted. Past answers that used the document are blanked. Account deletion removes everything. |

## How it works

```
browser ── Next.js (web) ── /api proxy ── Express (api) ── Postgres + pgvector
                                              │                  ▲
                                              └─ OpenRouter      │
                                          worker: parse → chunk → embed
```

**Indexing** (a separate worker, so it cannot stall chat):
parse → remove running headers and footers → chunk without crossing a page → embed with
`baai/bge-m3` through OpenRouter, with the user's key → switch the document to the new version.
If OpenRouter is busy, the document waits and is tried again (up to three times).

**Answering:**

1. A follow-up ("and the second one?") is rewritten into a standalone query.
2. Hybrid search over current versions only: vector similarity plus full-text (for codes, names
   and clause numbers), merged by reciprocal rank fusion. Top 8 passages.
3. If nothing is relevant, it says so without calling the model.
4. The model answers from numbered sources. As the answer streams, **each sentence is held until
   it passes four checks**: it cites a real source; its figures appear in that source; its wording
   matches; and it does not say "not" where the source sentence does not.
5. Sentences that fail are dropped and counted ("1 statement was left out because…").

## Decisions and trade-offs

**Check each sentence before showing it, not after.** This is the decision I would defend hardest.
The usual approach streams tokens and adds a warning afterwards; by then the user has read the
wrong number. Here an unverified claim never reaches the screen. The cost: text appears a sentence
at a time, and some correct sentences are withheld (heavy paraphrase, unit conversion, anything
computed such as a total). For people who act on these answers, that is the right way to fail.

**One Postgres for rows, vectors and the job queue.** Delete, version switch and tenant isolation
are each one transaction with nothing left behind in a second store. The cost: a dedicated vector
database would scale further.

**Row-level security, on top of application checks.** The API connects as a role that does not own
the tables. Tests prove cross-user reads, updates, deletes and forged inserts all fail.

**Embeddings from OpenRouter, with the user's key.** `baai/bge-m3`: multilingual, 1024 dimensions,
about $0.01 per million tokens, so indexing a long manual costs well under a cent. It replaced a
local CPU model (`bge-small-en-v1.5`): retrieval is stronger and no longer English-only, indexing is
faster, and the server no longer needs memory for a model. The costs: whole documents now go to an
embedding provider (under the same no-collection routing as answers), nothing is indexed until the
user saves a key, and indexing stops when OpenRouter is down. The model is fixed in code: vectors from
different models cannot be mixed, so changing it means a migration that re-indexes every document,
as [003](apps/api/migrations/003_openrouter_embeddings.sql) does.

**Your own OpenRouter key.** Stored AES-256-GCM encrypted, never returned to the browser. Every
request asks for providers that do not collect prompts (`data_collection: "deny"`). Answers default
to Gemini 4 Neon; summaries and query rewriting use the cheaper Gemini 4 Hydrogen.

**No RAG framework.** Retrieval, prompting and streaming are a few hundred lines in
[apps/api/src/rag](apps/api/src/rag). The checks above need control over every token.

## What I left out, and why

| Not built | Why |
|---|---|
| OCR for scanned PDFs | OCR errors would become confident wrong answers. Scanned pages are reported, not guessed. |
| Sharing and teams | Every privacy rule gets harder; no early user asked. |
| Password reset, email verification, SSO | Need an email service or identity provider. Required before a public launch. |
| Highlighting inside the PDF | Citations show the extracted passage and open the file at the page. |
| Reranker | Worth adding once an eval on real documents shows retrieval misses. |
| Excel, PowerPoint, HTML | Each needs its own table-aware parser. |
| Languages other than English | Vector search handles them, but keyword search and the sentence checks are tuned for English. |

## Biggest risks

1. **The checks prove a sentence is backed, not that it is right.** A true sentence that answers a
   different question passes. So does a figure taken from the wrong row of a table, because the
   number is in the cited passage. A subtle rewording can change meaning. The citation is there so
   people can check, and the UI should not be read as a guarantee.
2. **PDF table reconstruction is heuristic.** Merged cells, multi-line headers or unusual layouts
   can put a value under the wrong column, and the answer would be cited and wrong. The source
   panel shows what was extracted; compare it with the page for anything that matters.
3. **"List all…" and totals are unreliable.** Only 8 passages are searched, so a long list may be
   incomplete without saying so, and computed totals are withheld.
4. **Prompt injection is reduced, not solved.** Removing AI-directed lines is pattern matching and
   can be evaded. What limits the damage: no tools, no links or images in answers, a strict CSP,
   and the sentence checks.
5. **Privacy boundaries.** Whole documents (to be embedded and summarised) and matching passages
   (to answer) go to OpenRouter providers, under no-collection routing but not zero data
   retention. Files are not encrypted on disk, so whoever runs the server can read them. Deleted
   data can survive in backups and, until vacuumed, in database pages.
6. **Scale.** One API, one worker, local disk. Object storage and more workers come next.

## Deploying

### Render (one step)

[render.yaml](render.yaml) is a Render Blueprint. Push the repo to GitHub or GitLab, then in Render
choose **New > Blueprint** and pick the repository. It creates:

- a **private Postgres** (no internet access, pgvector enabled automatically), and
- one **web service** running the web app, API and indexing worker together, with a 10 GB disk
  for uploaded files. Database passwords and the encryption key are generated.

Nothing needs to be filled in: users add their own OpenRouter key in the app. When it is live,
open the service URL and sign up.

Things to know:

- **Paid plan.** Render disks need a paid web service. The blueprint asks for `1c-2g`. The web
  app, API and worker idle at about 130 MB together, so a smaller plan may be enough; check memory
  while indexing your largest PDFs before you downgrade.
- **Why one service:** a Render disk attaches to one service only, and both the API and the worker
  read uploaded files.
- **Brief downtime on each deploy:** Render stops the old instance before starting the new one when
  a disk is attached.
- **Never change `APP_ENCRYPTION_KEY`** after users have saved keys, or the saved keys become unreadable.
- **The database role:** on start, the app creates a restricted role `doclens_app` and connects as
  it, so row-level security applies. If Render's database user is not allowed to create roles,
  the service stops with a message saying so, rather than running without that protection.
  I tested this against a simulated Render setup, not on Render itself.

### Any machine with Docker

Run `docker compose up --build` behind an HTTPS reverse proxy. Set these in `.env` **before the
first start**: `POSTGRES_PASSWORD`, `DOCLENS_OWNER_PASSWORD`, `DOCLENS_APP_PASSWORD`,
`APP_ENCRYPTION_KEY`, `WEB_ORIGIN` (the public https URL) and `COOKIE_SECURE=true`. The web port is
bound to localhost, for the proxy to reach. See [.env.example](.env.example).

## Layout

| Path | Contents |
|---|---|
| [apps/api/src/rag](apps/api/src/rag) | retrieval, prompt, sentence checks, answering |
| [apps/api/src/ingest](apps/api/src/ingest) | parsers, table reconstruction, chunking, embeddings |
| [apps/api/migrations](apps/api/migrations) | schema and row-level security |
| [apps/api/test](apps/api/test), [apps/api/evals](apps/api/evals) | tests, eval and sample documents |
| [apps/web](apps/web) | Next.js and Tailwind UI |
| [docs/AI-SETUP.md](docs/AI-SETUP.md) | how AI tools were used, and where they were wrong |
| [docs/DEMO.md](docs/DEMO.md) | demo walkthrough |
