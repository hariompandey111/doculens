import { Router, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { ChatStreamEvent } from "@doclens/shared";
import { currentUser } from "../auth/sessions.js";
import { config } from "../config.js";
import { notFound } from "../lib/http.js";
import { answerQuestion } from "../rag/answer.js";
import { deleteConversation, getConversation, listConversations } from "../services/conversations.js";
import { getUser, requireApiKey, resolveChatModel } from "../services/users.js";

export const chatRouter = Router();
export const conversationsRouter = Router();

const chatLimiter = rateLimit({
  windowMs: 60_000,
  limit: config.CHAT_RATE_LIMIT,
  keyGenerator: (req) => currentUser(req).id,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "You're asking very quickly. Wait a moment.", code: "rate_limited" },
});

const Ask = z.object({
  question: z.string().trim().min(1, "Type a question.").max(2000),
  conversationId: z.guid().optional(),
  documentIds: z.array(z.guid()).max(50).optional(),
});

/** Answers as server-sent events. Errors before the stream starts are ordinary JSON errors. */
chatRouter.post("/", chatLimiter, async (req, res) => {
  const input = Ask.parse(req.body);
  const userId = currentUser(req).id;
  const apiKey = await requireApiKey(userId);
  const model = resolveChatModel((await getUser(userId)).chatModel);
  // Check the conversation before committing to a stream.
  if (input.conversationId) await getConversation(userId, input.conversationId);

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store, no-transform", // no-transform stops proxies buffering to compress
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();

  const abort = new AbortController();
  res.on("close", () => abort.abort());
  const emit = (event: ChatStreamEvent) => send(res, event);
  const heartbeat = setInterval(() => res.writableEnded || res.write(": keep-alive\n\n"), 15_000);
  try {
    await answerQuestion({ userId, apiKey, model, ...input, signal: abort.signal, emit });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

function send(res: Response, event: ChatStreamEvent) {
  if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`);
}

const id = (value: unknown) => {
  const parsed = z.guid().safeParse(value);
  if (!parsed.success) throw notFound("Conversation not found.");
  return parsed.data;
};

conversationsRouter.get("/", async (req, res) => {
  res.json({ conversations: await listConversations(currentUser(req).id) });
});

conversationsRouter.get("/:id", async (req, res) => {
  res.json(await getConversation(currentUser(req).id, id(req.params.id)));
});

conversationsRouter.delete("/:id", async (req, res) => {
  await deleteConversation(currentUser(req).id, id(req.params.id));
  res.status(204).end();
});
