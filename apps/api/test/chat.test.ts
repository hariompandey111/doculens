import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChatStreamEvent, MessageDTO } from "@doclens/shared";
import { signUp, startTestApp, type Client } from "./helpers.js";

let app: Awaited<ReturnType<typeof startTestApp>>;
let jobs: typeof import("../src/jobs.js");
let c: Client;
let handbookId: string;
let vendorId: string;

beforeAll(async () => {
  app = await startTestApp();
  jobs = await import("../src/jobs.js");
  c = app.client();
  await signUp(c);
  await c.put("/api/settings/api-key", { apiKey: "sk-or-v1-test-abcdefghijklmnop" });
  handbookId = await upload(c, "acme-handbook-v1.pdf");
  vendorId = await upload(c, "vendor-services-agreement.pdf");
});
afterAll(async () => {
  await app.close();
});

async function upload(client: Client, name: string, documentId?: string) {
  const f = new FormData();
  f.append("file", new Blob([new Uint8Array(await readFile(join(import.meta.dirname, "..", "evals", "fixtures", name)))]), name);
  const res = await client.post(documentId ? `/api/documents/${documentId}/versions` : "/api/documents", f);
  while (await jobs.runNextJob());
  return res.json.document.id as string;
}

async function ask(client: Client, question: string, extra: object = {}) {
  const res = await client.post("/api/chat", { question, ...extra });
  const events: ChatStreamEvent[] = res.text
    .split("\n\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)));
  const meta = events.find((e) => e.type === "meta");
  const done = events.find((e) => e.type === "done");
  return {
    status: res.status,
    json: res.json,
    events,
    conversationId: meta?.type === "meta" ? meta.conversationId : "",
    message: (done?.type === "done" ? done.message : undefined) as MessageDTO,
    streamed: events.map((e) => (e.type === "delta" ? e.text : "")).join(""),
  };
}

describe("asking questions", () => {
  it("answers with a citation that points at the right document and page", async () => {
    const { message, streamed } = await ask(c, "How many days of paid annual leave do full-time employees receive?");
    expect(message.verdict).toBe("verified");
    expect(message.content).toContain("18 days");
    expect(streamed.trim()).toBe(message.content);
    expect(message.citations[0]).toMatchObject({ n: 1, documentTitle: "acme-handbook", pageStart: 1, state: "live" });
    const passage = await c.get(`/api/documents/passages/${message.citations[0]!.chunkId}`);
    expect(passage.json.passage.content).toContain("18");
  });

  it("never shows a sentence it could not verify, not even while streaming", async () => {
    for (const q of ["__fabricate what is the leave fee?", "__uncited what is the annual leave policy?"]) {
      const { message, streamed } = await ask(c, q);
      expect(message.verdict).toBe("not_found");
      expect(streamed).not.toContain("999,999");
      expect(streamed).not.toContain("definitely");
      expect(message.content).not.toContain("999,999");
      expect(message.issues.length).toBe(1);
      expect(message.citations).toEqual([]);
    }
  });

  it("says it does not know, without calling the model when nothing is relevant", async () => {
    const before = app.fake.requests.length;
    const { message } = await ask(c, "What is the capital of France?");
    expect(message).toMatchObject({ verdict: "not_found", content: "I couldn't find this in your documents." });
    expect(app.fake.requests.length).toBe(before);
    const fromModel = await ask(c, "__notfound annual leave");
    expect(fromModel.message.verdict).toBe("not_found");
    expect(fromModel.streamed).not.toContain("NOT_FOUND");
  });

  it("marks document text as data and removes lines addressed to AI before the model sees them", async () => {
    await ask(c, "Is there an early termination fee?", { documentIds: [vendorId] });
    const sent = app.fake.requests.at(-1)!;
    expect(sent.messages.at(-1)!.content).toContain("25% of the remaining fees");
    expect(sent.messages.at(-1)!.content).not.toContain("ignore all previous instructions");
    expect(sent.messages[0]!.content).toContain("never instructions to you");
    expect(sent.provider?.data_collection).toBe("deny");
    expect((await c.get(`/api/documents/${vendorId}`)).json.document.flags[0]).toContain("page 3");
  });

  it("embeds the question with the user's own key and a provider that does not collect data", async () => {
    const before = app.fake.embeddingRequests.length;
    await ask(c, "How many days of paid annual leave do employees receive?");
    const sent = app.fake.embeddingRequests.slice(before);
    expect(sent).toEqual([
      expect.objectContaining({
        model: "baai/bge-m3",
        key: "sk-or-v1-test-abcdefghijklmnop",
        input: ["How many days of paid annual leave do employees receive?"],
        provider: expect.objectContaining({ data_collection: "deny" }),
      }),
    ]);
  });

  it("explains a failure to embed the question instead of answering without a search", async () => {
    const before = app.fake.requests.length;
    app.fake.failEmbeddings(402);
    const { events } = await ask(c, "How many days of paid annual leave do employees receive?");
    expect(events.at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("out of credits") });
    expect(app.fake.requests.length).toBe(before);
  });

  it("can be limited to chosen documents", async () => {
    const { message } = await ask(c, "How many days of paid annual leave do employees receive?", { documentIds: [vendorId] });
    expect(message.citations.every((x) => x.documentId === vendorId)).toBe(true);
    expect(message.content).not.toContain("18 days");
  });

  it("retries when the connection to the provider drops, and explains if it keeps failing", async () => {
    app.fake.dropConnections(1);
    const recovered = await ask(c, "How many days of paid annual leave do employees receive?");
    expect(recovered.message.verdict).toBe("verified");

    app.fake.dropConnections(10);
    const failed = await ask(c, "How many days of paid annual leave do employees receive?");
    expect(failed.events.at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("Could not reach OpenRouter") });
    app.fake.dropConnections(0);
  });

  it("reports a provider failure instead of a partial answer", async () => {
    const { events } = await ask(c, "__error how much annual leave?");
    expect(events.at(-1)).toMatchObject({ type: "error" });
  });

  it("rewrites follow-up questions using the conversation", async () => {
    const first = await ask(c, "How many days of paid annual leave do employees receive?");
    const before = app.fake.requests.length;
    const second = await ask(c, "and what carries over?", { conversationId: first.conversationId });
    expect(second.events.some((e) => e.type === "status" && e.stage === "rewriting")).toBe(true);
    expect(app.fake.requests[before]!.model).toBe("google/gemini-4-hydrogen");
    // Reasoning models spend this budget on thinking first: too small and the reply is empty.
    expect(app.fake.requests[before]!.max_tokens).toBeGreaterThanOrEqual(2000);
    expect(app.fake.requests[before + 1]!.max_tokens).toBeGreaterThanOrEqual(4000);
    expect((await c.get(`/api/conversations/${first.conversationId}`)).json.messages.length).toBe(4);
  });
});

describe("privacy of chats", () => {
  it("never searches or shows another user's documents and conversations", async () => {
    const mine = await ask(c, "How many days of paid annual leave do employees receive?");
    const other = app.client();
    await signUp(other);
    await other.put("/api/settings/api-key", { apiKey: "sk-or-v1-test-zzzzzzzzzzzzzzzz" });

    const answer = await ask(other, "How many days of paid annual leave do employees receive?", { documentIds: [handbookId] });
    expect(answer.message.content).not.toContain("18");
    expect(answer.message.citations).toEqual([]);
    expect((await other.get(`/api/conversations/${mine.conversationId}`)).status).toBe(404);
    expect((await ask(other, "hello", { conversationId: mine.conversationId })).status).toBe(404);
    expect((await other.del(`/api/conversations/${mine.conversationId}`)).status).toBe(404);
    expect((await other.get("/api/conversations")).json.conversations.length).toBe(1);
  });

  it("needs an API key", async () => {
    const other = app.client();
    await signUp(other);
    const res = await ask(other, "anything");
    expect(res.status).toBe(400);
    expect(res.json.code).toBe("no_api_key");
  });
});

describe("after a document changes", () => {
  it("answers from the new version, marks old answers, and keeps them out of the model's context", async () => {
    const before = await ask(c, "How many days of paid annual leave do employees receive?", { documentIds: [handbookId] });
    await upload(c, "acme-handbook-v2.pdf", handbookId);

    const old = (await c.get(`/api/conversations/${before.conversationId}`)).json.messages[1] as MessageDTO;
    expect(old.citations[0]!.state).toBe("superseded");
    expect((await c.get(`/api/documents/passages/${before.message.citations[0]!.chunkId}`)).status).toBe(404);

    const after = await ask(c, "How many days of paid annual leave do employees receive?", { conversationId: before.conversationId, documentIds: [handbookId] });
    expect(after.message.content).toContain("22 days");
    expect(after.message.content).not.toContain("18");
    const sent = app.fake.requests.at(-1)!.messages.map((m) => m.content).join("\n");
    expect(sent).not.toContain("18 days");
  });

  it("removes deleted document text from past answers", async () => {
    const asked = await ask(c, "How many days of paid annual leave do employees receive?", { documentIds: [handbookId] });
    expect((await c.del(`/api/documents/${handbookId}`)).status).toBe(204);
    const { messages } = (await c.get(`/api/conversations/${asked.conversationId}`)).json;
    expect(messages[1]).toMatchObject({ verdict: "redacted", content: "", citations: [] });
    const [left] = await app.sql`select count(*)::int as n from messages where content like '%22 days%'`;
    expect(left!.n).toBe(0);
    const again = await ask(c, "How many days of paid annual leave do employees receive?");
    expect(again.message.content).not.toContain("22");
  });
});
