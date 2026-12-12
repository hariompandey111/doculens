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

async function newUser() {
  const c = app.client();
  const u = await signUp(c);
  return { c, ...u };
}

describe("upload and indexing", () => {
  let c: Client;
  let userId: string;
  let docId: string;
  let v1: string;

  it("queues an upload, then indexes it", async () => {
    ({ c, id: userId } = await newUser());
    const res = await c.post("/api/documents", await form("acme-handbook-v1.pdf"));
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    docId = res.json.document.id;
    expect(res.json.document.currentVersion).toBeNull();
    expect(res.json.document.pendingVersion.status).toBe("queued");

    await drain();
    const { document } = (await c.get(`/api/documents/${docId}`)).json;
    v1 = document.currentVersion.id;
    expect(document.currentVersion).toMatchObject({ status: "ready", versionNo: 1, pageCount: 3 });
    expect(document.pendingVersion).toBeNull();
    expect(document.summaryStatus).toBe("none"); // no API key yet
    expect(await chunkText(userId, docId)).toContain("18 days of paid annual leave");
  });

  it("writes a summary once a key is saved, with a provider that does not collect data", async () => {
    await c.put("/api/settings/api-key", { apiKey: "sk-or-v1-test-abcdefghijklmnop" });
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
