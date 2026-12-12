import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signUp, startTestApp, type Client } from "./helpers.js";

let app: Awaited<ReturnType<typeof startTestApp>>;
let jobs: typeof import("../src/jobs.js");
let storage: typeof import("../src/services/storage.js");
let db: typeof import("../src/db/client.js");

beforeAll(async () => {
  app = await startTestApp();
  jobs = await import("../src/jobs.js");
  storage = await import("../src/services/storage.js");
  db = await import("../src/db/client.js");
});
afterAll(async () => {
  await app.close();
});

const fixture = (name: string) => readFile(join(import.meta.dirname, "..", "evals", "fixtures", name));

async function form(name: string, data?: Buffer) {
  const f = new FormData();
  f.append("file", new Blob([new Uint8Array(data ?? (await fixture(name)))]), name);
  return f;
}

const drain = async () => {
  while (await jobs.runNextJob());
};

const chunkText = async (userId: string, documentId: string) =>
  (await db.withUser(userId, (tx) => tx<{ content: string }[]>`select content from chunks where document_id = ${documentId} order by ordinal`))
    .map((c) => c.content)
    .join("\n");

const fileOf = async (userId: string, versionId: string) =>
  storage.filePath(storage.storageKeyFor(userId, versionId));

const KEY = "sk-or-v1-test-abcdefghijklmnop";

async function newUser({ key = true } = {}) {
  const c = app.client();
  const u = await signUp(c);
  if (key) await c.put("/api/settings/api-key", { apiKey: KEY });
  return { c, ...u };
}

describe("upload and indexing", () => {
  let c: Client;
  let userId: string;
  let docId: string;
  let v1: string;

  it("queues an upload, and waits for an API key before indexing it", async () => {
    ({ c, id: userId } = await newUser({ key: false }));
    const res = await c.post("/api/documents", await form("acme-handbook-v1.pdf"));
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    docId = res.json.document.id;
    expect(res.json.document.currentVersion).toBeNull();
    expect(res.json.document.pendingVersion.status).toBe("queued");

    const before = app.fake.embeddingRequests.length;
    await drain();
    const { document } = (await c.get(`/api/documents/${docId}`)).json;
    expect(document.pendingVersion.status).toBe("queued");
    expect(document.currentVersion).toBeNull();
    expect(app.fake.embeddingRequests.length).toBe(before); // nothing sent anywhere without a key
  });

  it("indexes once a key is saved, embedding with that key and a provider that does not collect data", async () => {
    await c.put("/api/settings/api-key", { apiKey: KEY });
    const before = app.fake.embeddingRequests.length;
    await drain();
    const { document } = (await c.get(`/api/documents/${docId}`)).json;
    v1 = document.currentVersion.id;
    expect(document.currentVersion).toMatchObject({ status: "ready", versionNo: 1, pageCount: 3 });
    expect(document.pendingVersion).toBeNull();
    expect(await chunkText(userId, docId)).toContain("18 days of paid annual leave");

    const sent = app.fake.embeddingRequests.slice(before);
    expect(sent.length).toBeGreaterThan(0);
    for (const r of sent) {
      expect(r).toMatchObject({ model: "baai/bge-m3", key: KEY, provider: { data_collection: "deny" } });
    }
    expect(sent.flatMap((r) => r.input).length).toBe(document.currentVersion.chunkCount);
  });

  it("stores each passage with its own vector, whatever order the provider answers in", async () => {
    const { fakeEmbedding } = await import("./fake-openrouter.js");
    const rows = await db.withUser(userId, (tx) => tx<{ searchText: string; embedding: string }[]>`
      select search_text, embedding::text from chunks where document_id = ${docId} order by ordinal`);
    for (const row of rows) {
      const stored = JSON.parse(row.embedding) as number[];
      const expected = fakeEmbedding(row.searchText);
      expect(stored.length).toBe(1024);
      expect(stored[expected.indexOf(Math.max(...expected))]).toBeCloseTo(Math.max(...expected), 4);
    }
  });

  it("writes a summary with a provider that does not collect data", async () => {
    await drain();
    const { document } = (await c.get(`/api/documents/${docId}`)).json;
    expect(document.summaryStatus).toBe("ready");
    expect(document.summary).toContain("acme-handbook");
    expect(document.suggestedQuestions.length).toBeGreaterThan(0);
    expect(app.fake.requests.at(-1)!.provider?.data_collection).toBe("deny");
    expect(app.fake.requests.at(-1)!.max_tokens).toBeGreaterThanOrEqual(4000);
  });

  it("keeps answering from the old version until the new one is ready, then removes the old one", async () => {
    const oldFile = await fileOf(userId, v1);
    expect(existsSync(oldFile)).toBe(true);
    const res = await c.post(`/api/documents/${docId}/versions`, await form("acme-handbook-v2.pdf"));
    expect(res.status).toBe(201);
    expect(res.json.document.currentVersion.versionNo).toBe(1);
    expect(res.json.document.pendingVersion.versionNo).toBe(2);
    expect(await chunkText(userId, docId)).toContain("18 days");

    await drain();
    const { document } = (await c.get(`/api/documents/${docId}`)).json;
    expect(document.currentVersion.versionNo).toBe(2);
    const text = await chunkText(userId, docId);
    expect(text).toContain("22 days of paid annual leave");
    expect(text).not.toContain("18 days");
    expect(document.versions.find((v: { versionNo: number }) => v.versionNo === 1).status).toBe("superseded");
    expect(existsSync(oldFile)).toBe(false);
  });

  it("refuses an identical re-upload", async () => {
    const res = await c.post(`/api/documents/${docId}/versions`, await form("acme-handbook-v2.pdf"));
    expect(res.status).toBe(400);
    expect(res.json.code).toBe("same_as_current");
  });

  it("keeps the old version when a new one cannot be read", async () => {
    await c.post(`/api/documents/${docId}/versions`, await form("broken.pdf", Buffer.from("%PDF-1.7\nnot really a pdf")));
    await drain();
    const { document } = (await c.get(`/api/documents/${docId}`)).json;
    expect(document.currentVersion.versionNo).toBe(2);
    expect(document.pendingVersion).toMatchObject({ status: "failed" });
    expect(document.pendingVersion.error).toContain("could not be read");
  });

  it("serves the file only to its owner, and hides everything from others", async () => {
    const mine = await c.get(`/api/documents/${docId}/file`);
    expect(mine.status).toBe(200);
    expect(mine.headers.get("content-type")).toBe("application/pdf");

    const [chunk] = await db.withUser(userId, (tx) => tx`select id from chunks where document_id = ${docId} limit 1`);
    expect((await c.get(`/api/documents/passages/${chunk!.id}`)).status).toBe(200);

    const { c: other } = await newUser();
    for (const res of [
      await other.get(`/api/documents/${docId}`),
      await other.get(`/api/documents/${docId}/file`),
      await other.get(`/api/documents/passages/${chunk!.id}`),
      await other.patch(`/api/documents/${docId}`, { title: "mine now" }),
      await other.post(`/api/documents/${docId}/versions`, await form("it-security-policy.md")),
      await other.del(`/api/documents/${docId}`),
    ]) {
      expect(res.status).toBe(404);
    }
    expect((await other.get("/api/documents")).json.documents).toEqual([]);
    expect((await c.get(`/api/documents/${docId}`)).json.document.title).toBe("acme-handbook");
  });

  it("deletes the document, its passages, embeddings and files", async () => {
    const { document } = (await c.get(`/api/documents/${docId}`)).json;
    const file = await fileOf(userId, document.currentVersion.id);
    expect((await c.del(`/api/documents/${docId}`)).status).toBe(204);
    expect((await c.get(`/api/documents/${docId}`)).status).toBe(404);
    expect(await chunkText(userId, docId)).toBe("");
    const left = await db.withUser(userId, (tx) => tx`select 1 from document_versions where document_id = ${docId}`);
    expect(left.length).toBe(0);
    expect(existsSync(file)).toBe(false);
  });
});

describe("upload checks", () => {
  it("rejects unsupported or mismatched files and keeps non-English names", async () => {
    const { c } = await newUser();
    expect((await c.post("/api/documents", await form("photo.png", Buffer.from("\x89PNG....")))).status).toBe(400);
    expect((await c.post("/api/documents", await form("fake.pdf", Buffer.from("plain text")))).status).toBe(400);
    const ok = await c.post("/api/documents", await form("नीति – résumé.txt", Buffer.from("Some policy text here.")));
    expect(ok.json.document.title).toBe("नीति – résumé");
  });

  it("explains a scanned PDF instead of indexing nothing", async () => {
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.create();
    doc.addPage();
    const { c } = await newUser();
    const res = await c.post("/api/documents", await form("scan.pdf", Buffer.from(await doc.save())));
    await drain();
    const { document } = (await c.get(`/api/documents/${res.json.document.id}`)).json;
    expect(document.pendingVersion.error).toContain("scan");
  });
});

it("refuses to index a document that is far too long, with a reason", async () => {
  const { c } = await newUser();
  const huge = Buffer.from("A line of text about warranty terms and conditions.\n\n".repeat(120_000));
  const res = await c.post("/api/documents", await form("huge.txt", huge));
  await drain();
  const { document } = (await c.get(`/api/documents/${res.json.document.id}`)).json;
  expect(document.pendingVersion.error).toContain("too long");
});

describe("uploading a newer copy as if it were a new document", () => {
  it("asks before keeping two versions, and refuses an identical file", async () => {
    const { c } = await newUser();
    const first = await c.post("/api/documents", await form("acme-handbook-v1.pdf"));
    await drain();

    const again = await c.post("/api/documents", await form("acme-handbook-v1.pdf"));
    expect(again.status).toBe(409);
    expect(again.json.code).toBe("duplicate");

    const newer = await c.post("/api/documents", await form("acme-handbook-v2.pdf"));
    expect(newer.status).toBe(409);
    expect(newer.json).toMatchObject({ code: "possible_new_version", documentId: first.json.document.id });
    expect((await c.get("/api/documents")).json.documents.length).toBe(1);

    const both = await c.post("/api/documents?keepBoth=true", await form("acme-handbook-v2.pdf"));
    expect(both.status).toBe(201);
  });

  it("recognises version markers in names, without confusing unrelated files", async () => {
    const { nameKey } = await import("../src/services/names.js");
    expect(nameKey("Handbook v2 (final).pdf")).toBe(nameKey("handbook_v3.pdf"));
    expect(nameKey("price-list 2025-04-01.pdf")).toBe(nameKey("Price List 2026.docx"));
    expect(nameKey("vendor-contract.pdf")).not.toBe(nameKey("vendor-invoice.pdf"));
    expect(nameKey("Q3 report.pdf")).not.toBe(nameKey("Q4 report.pdf"));
  });
});

describe("indexing through OpenRouter", () => {
  beforeAll(drain); // earlier tests leave uploads queued: they must not use up the failures set here

  const versionOf = async (c: Client, documentId: string) => (await c.get(`/api/documents/${documentId}`)).json.document;
  /** Makes a version waiting out a back-off claimable now. */
  const skipWait = (userId: string) =>
    db.withUser(userId, (tx) => tx`update document_versions set not_before = null where user_id = ${userId}`);

  it("retries later when OpenRouter is busy, then indexes", async () => {
    const { c, id } = await newUser();
    app.fake.failEmbeddings(429);
    const res = await c.post("/api/documents", await form("it-security-policy.md"));
    await drain();
    let doc = await versionOf(c, res.json.document.id);
    expect(doc.pendingVersion).toMatchObject({ status: "queued" });
    expect(doc.pendingVersion.error).toContain("rate-limiting");

    await skipWait(id);
    await drain();
    doc = await versionOf(c, res.json.document.id);
    expect(doc.currentVersion).toMatchObject({ status: "ready", error: null });
  });

  it("gives up after three busy attempts, with a reason the user can act on", async () => {
    const { c, id } = await newUser();
    app.fake.failEmbeddings(503, 503, 503);
    const res = await c.post("/api/documents", await form("it-security-policy.md"));
    for (let i = 0; i < 3; i++) {
      await skipWait(id);
      await drain();
    }
    const doc = await versionOf(c, res.json.document.id);
    expect(doc.pendingVersion.status).toBe("failed");
    expect(doc.pendingVersion.error).toContain("provider");
  });

  it("fails with a clear reason when the key is rejected, and can be retried after fixing it", async () => {
    const { c } = await newUser();
    app.fake.failEmbeddings(401);
    const res = await c.post("/api/documents", await form("it-security-policy.md"));
    await drain();
    let doc = await versionOf(c, res.json.document.id);
    expect(doc.pendingVersion.status).toBe("failed");
    expect(doc.pendingVersion.error).toContain("key was rejected");

    expect((await c.post(`/api/documents/${doc.id}/versions/${doc.pendingVersion.id}/retry`)).status).toBe(200);
    await drain();
    doc = await versionOf(c, doc.id);
    expect(doc.currentVersion.status).toBe("ready");
  });

  it("refuses vectors of the wrong size instead of storing them", async () => {
    const { c } = await newUser();
    app.fake.setEmbeddingDimensions(384);
    try {
      const res = await c.post("/api/documents", await form("it-security-policy.md"));
      await drain();
      const doc = await versionOf(c, res.json.document.id);
      expect(doc.pendingVersion.status).toBe("failed");
      expect(doc.currentVersion).toBeNull();
    } finally {
      app.fake.setEmbeddingDimensions(1024);
    }
  });

  it("re-indexes the live version in place, keeping its summary and answering from one version", async () => {
    const { c, id } = await newUser();
    const res = await c.post("/api/documents", await form("it-security-policy.md"));
    await drain();
    const before = await versionOf(c, res.json.document.id);
    expect(before.summaryStatus).toBe("ready");

    // What migration 003 does to every live version: passages dropped, version queued again.
    await db.withUser(id, async (tx) => {
      await tx`delete from chunks where version_id = ${before.currentVersion.id}`;
      await tx`update document_versions set status = 'queued', attempts = 0 where id = ${before.currentVersion.id}`;
    });
    const during = await versionOf(c, before.id);
    expect(during.currentVersion).toMatchObject({ id: before.currentVersion.id, status: "queued" });

    const summaries = app.fake.requests.length;
    await drain();
    expect(app.fake.requests.length).toBe(summaries); // the summary is kept, not written again
    const after = await versionOf(c, before.id);
    expect(after.currentVersion).toMatchObject({ id: before.currentVersion.id, status: "ready" });
    expect(after.summaryStatus).toBe("ready");
    expect(after.summary).toBe(before.summary);
    expect(await chunkText(id, before.id)).not.toBe("");
  });
});

it("explains a saved key that can no longer be read, instead of leaving uploads stuck", async () => {
  await drain();
  const { c, id } = await newUser();
  // What a changed APP_ENCRYPTION_KEY does to keys saved before the change.
  await db.withUser(id, (tx) => tx`update users set api_key_enc = 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA' where id = ${id}`);
  const res = await c.post("/api/documents", await form("it-security-policy.md"));
  await drain();
  const { document } = (await c.get(`/api/documents/${res.json.document.id}`)).json;
  expect(document.pendingVersion.status).toBe("failed");
  expect(document.pendingVersion.error).toContain("Save it again in Settings");

  const chat = await c.post("/api/chat", { question: "What is the password policy?" });
  expect(chat.status).toBe(400);
  expect(chat.json.error).toContain("Save it again in Settings");

  // Saving the key again picks up what failed for that reason, without a retry per document.
  await c.put("/api/settings/api-key", { apiKey: KEY });
  await drain();
  const after = (await c.get(`/api/documents/${res.json.document.id}`)).json.document;
  expect(after.currentVersion).toMatchObject({ status: "ready" });
});
