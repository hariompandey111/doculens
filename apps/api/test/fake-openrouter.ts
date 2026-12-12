/**
 * A stand-in for the OpenRouter API, so the whole app can be tested and demoed without a key or
 * cost. It is deliberately simple: it "answers" by quoting the best-matching sentence from the
 * sources it was given. Special words in a question trigger misbehaviour a real model might show:
 *   __uncited    an answer with no citation
 *   __fabricate  a number that is not in any source
 *   __notfound   the NOT_FOUND reply
 *   __error      a stream that fails part-way
 * Any API key containing "invalid" is rejected.
 *
 * Run standalone for manual testing:  npx tsx test/fake-openrouter.ts
 * then start the API with OPENROUTER_BASE_URL=http://127.0.0.1:4111/api/v1
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeRequest {
  model: string;
  messages: { role: string; content: string }[];
  provider?: { data_collection?: string };
  stream?: boolean;
  max_tokens?: number;
  response_format?: { json_schema?: { name?: string } };
}

const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !STOP.has(w)));
const STOP = new Set(["the", "and", "for", "what", "how", "does", "with", "this", "that", "are", "was", "is", "much", "many"]);

export function fakeAnswer(userMessage: string): string {
  const question = userMessage.split("Question:").pop()!.trim();
  if (question.includes("__uncited")) return "The answer is definitely yes and applies to everyone without exception.";
  if (question.includes("__fabricate")) return "The fee is 999,999 dollars per month [1].";
  if (question.includes("__notfound")) return "NOT_FOUND The documents do not cover this.";

  const q = words(question);
  let best = { score: 0, n: 0, sentence: "" };
  for (const m of userMessage.matchAll(/<source id="(\d+)"[^>]*>\n([\s\S]*?)\n<\/source>/g)) {
    const body = m[2]!;
    // A table row is a "sentence" here; its header row gives the words to match it by.
    const header = body.includes("|") ? body.split("\n").find((l) => l.startsWith("|")) ?? "" : "";
    for (const sentence of body.split(/\n|(?<=[.!?])\s+/)) {
      const s = words(`${sentence} ${sentence.startsWith("|") ? header : ""}`);
      const score = [...q].filter((w) => s.has(w)).length;
      if (score > best.score && sentence.trim().length > 8) best = { score, n: Number(m[1]), sentence: sentence.trim() };
    }
  }
  if (!best.n) return "NOT_FOUND The documents do not mention this.";
  const text = best.sentence.startsWith("|")
    ? best.sentence.split("|").map((c) => c.trim()).filter(Boolean).join(", ")
    : best.sentence.replace(/[.!?]$/, "");
  return `${text} [${best.n}].`;
}

function fakeSummary(userMessage: string): string {
  const title = /Title: (.*)/.exec(userMessage)?.[1] ?? "document";
  return JSON.stringify({
    summary: `This is a short summary of ${title}.`,
    topics: ["testing", "documents"],
    suggested_questions: [`What does ${title} cover?`],
  });
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

export async function startFakeOpenRouter(port = 0) {
  const requests: FakeRequest[] = [];
  let drops = 0;

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const server = createServer(async (req, res) => {
    // Simulates a network failure: the connection closes before any response.
    if (drops > 0 && req.url?.endsWith("/chat/completions")) {
      drops--;
      req.socket.destroy();
      return;
    }
    const key = (req.headers.authorization ?? "").replace("Bearer ", "");
    if (!key || key.includes("invalid")) return json(res, 401, { error: { code: 401, message: "Invalid credentials" } });
    if (req.url?.endsWith("/key")) return json(res, 200, { data: { label: "fake", limit_remaining: null } });
    if (!req.url?.endsWith("/chat/completions")) return json(res, 404, { error: { message: "not found" } });

    const body = JSON.parse(await readBody(req)) as FakeRequest;
    requests.push(body);
    const user = body.messages[body.messages.length - 1]!.content;
    const system = body.messages[0]!.content;

    if (body.response_format?.json_schema?.name === "document_summary") {
      return json(res, 200, { choices: [{ message: { content: fakeSummary(user) } }] });
    }
    if (system.startsWith("Rewrite")) {
      const previous = /User: (.*)/.exec(user)?.[1] ?? "";
      const latest = user.split("Latest question:").pop()!.trim();
      return json(res, 200, { choices: [{ message: { content: `${latest} ${previous}`.trim() } }] });
    }

    const answer = fakeAnswer(user);
    if (!body.stream) return json(res, 200, { choices: [{ message: { content: answer } }] });

    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(": OPENROUTER PROCESSING\n\n");
    const send = (o: unknown) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    if (user.includes("__error")) {
      send({ choices: [{ delta: { content: "Partial " } }] });
      send({ error: { code: 502, message: "provider went away" }, choices: [{ delta: {}, finish_reason: "error" }] });
      return res.end();
    }
    for (let i = 0; i < answer.length; i += 7) send({ choices: [{ delta: { content: answer.slice(i, i + 7) } }] });
    res.end("data: [DONE]\n\n");
  });

  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const { port: actual } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${actual}/api/v1`,
    requests,
    /** Closes the next n model connections without answering. */
    dropConnections: (n: number) => {
      drops = n;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

if (process.argv[1]?.endsWith("fake-openrouter.ts")) {
  void startFakeOpenRouter(Number(process.env.FAKE_PORT ?? 4111)).then((f) => console.log(`fake OpenRouter on ${f.url}`));
}
