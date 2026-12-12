import type { AnswerVerdict, ChatStreamEvent, MessageDTO, VerificationIssue } from "@doclens/shared";
import { config } from "../config.js";
import { withUser } from "../db/client.js";
import { notFound } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { complete, LlmError, streamCompletion } from "../llm/openrouter.js";
import { loadMessages } from "../services/conversations.js";
import { buildAnswerMessages, buildRewriteMessages, NOT_FOUND, type HistoryTurn } from "./prompt.js";
import { retrieve, type RetrievedChunk } from "./retrieve.js";
import { neutralise } from "../ingest/index.js";
import { describeWithheld, isPlainAbsence, SentenceBuffer, verifySentence, type Source } from "./verify.js";

/**
 * One question, one answer:
 *   rewrite follow-ups -> retrieve -> refuse if nothing relevant -> generate ->
 *   check every sentence before releasing it -> save with its citations.
 */

/** Below this cosine similarity, with no keyword match either, nothing relevant was found. */
export const MIN_SIMILARITY = 0.45;

const NOT_FOUND_TEXT = "I couldn't find this in your documents.";
const NOT_VERIFIED_TEXT =
  "I couldn't give an answer that I can back up from your documents. Try rephrasing the question, or open the document and check the relevant section.";
const NOTHING_TO_SEARCH = "There are no documents ready to search yet. Upload one, or wait until processing finishes.";

interface Cited {
  n: number;
  chunk: RetrievedChunk;
}

export interface AskInput {
  userId: string;
  apiKey: string;
  model: string;
  question: string;
  conversationId?: string;
  documentIds?: string[];
  signal: AbortSignal;
  emit: (event: ChatStreamEvent) => void;
}

export async function answerQuestion(input: AskInput): Promise<void> {
  const { userId, question, emit, signal } = input;

  const { conversationId, userMessageId, history } = await withUser(userId, async (tx) => {
    let conversationId = input.conversationId;
    let history: HistoryTurn[] = [];
    if (conversationId) {
      const [found] = await tx`select 1 from conversations where id = ${conversationId} for update`;
      if (!found) throw notFound("Conversation not found.");
      history = toHistory(await loadMessages(tx, conversationId));
    } else {
      const title = question.length > 60 ? `${question.slice(0, 57)}…` : question;
      const [created] = await tx<{ id: string }[]>`
        insert into conversations (user_id, title) values (${userId}, ${title}) returning id`;
      conversationId = created!.id;
    }
    const [message] = await tx<{ id: string }[]>`
      insert into messages (conversation_id, user_id, role, content) values (${conversationId}, ${userId}, 'user', ${question})
      returning id`;
    return { conversationId, userMessageId: message!.id, history };
  });
  emit({ type: "meta", conversationId, userMessageId });

  const finish = async (content: string, verdict: AnswerVerdict, issues: VerificationIssue[] = [], cited: Cited[] = []) => {
    const message = await save(userId, conversationId, input.model, content, verdict, issues, cited);
    emit({ type: "done", message });
  };

  try {
    let query = question;
    if (history.length) {
      emit({ type: "status", stage: "rewriting" });
      query = await rewrite(input, history);
    }

    emit({ type: "status", stage: "searching" });
    const found = await retrieve(userId, input.apiKey, query, { documentIds: input.documentIds, signal });
    if (!found.documentsSearched) return await finish(NOTHING_TO_SEARCH, "not_found");
    if (!found.chunks.length || (found.topSimilarity < MIN_SIMILARITY && !found.keywordHits)) {
      return await finish(NOT_FOUND_TEXT, "not_found");
    }

    emit({ type: "status", stage: "answering" });
    const sources: Source[] = found.chunks.map((c) => ({
      text: `${c.documentTitle}\n${c.section ?? ""}\n${neutralise(c.content)}`,
      pages: c.pageStart === null ? [] : [c.pageStart, c.pageEnd ?? c.pageStart],
    }));

    const numbering = new Map<number, number>(); // source index -> number shown, in order of use
    const withheld: VerificationIssue["kind"][] = [];
    let content = "";
    let claims = 0;

    let inTable = false;
    const release = (segment: string) => {
      const trailing = /\s*$/.exec(segment)![0];
      const isRow = segment.trimStart().startsWith("|");
      const verdict = verifySentence(segment.trimEnd(), sources, question, { tableHeader: isRow && !inTable });
      inTable = isRow;
      if (!verdict.keep) {
        withheld.push(verdict.reason);
        // Keep the line structure when a whole line is dropped.
        if (trailing.includes("\n") && content && !content.endsWith("\n")) {
          content += "\n";
          emit({ type: "delta", text: "\n" });
        }
        return;
      }
      for (const n of verdict.cited) if (!numbering.has(n)) numbering.set(n, numbering.size + 1);
      if (verdict.cited.length) claims++;
      const text = verdict.text.replace(/\[(\d+)\]/g, (_, n) => `[${numbering.get(Number(n)) ?? n}]`) + trailing;
      content += text;
      emit({ type: "delta", text });
    };

    const buffer = new SentenceBuffer();
    let raw = "";
    let refused: boolean | null = null; // unknown until the first few characters arrive
    for await (const delta of streamCompletion({
      apiKey: input.apiKey,
      model: input.model,
      messages: buildAnswerMessages(question, found.chunks, history),
      signal,
    })) {
      raw += delta;
      if (refused === null) {
        const start = raw.trimStart();
        if (start.length < NOT_FOUND.length && NOT_FOUND.startsWith(start)) continue;
        refused = start.startsWith(NOT_FOUND);
        if (!refused) buffer.push(raw).forEach(release);
        continue;
      }
      if (!refused) buffer.push(delta).forEach(release);
    }

    if (refused || raw.trimStart().startsWith(NOT_FOUND)) {
      const reason = raw.trimStart().slice(NOT_FOUND.length).replace(/^[\s:.-]+/, "").replace(/\[\d+\]/g, "").trim();
      // The model's one-line reason is shown only if it says what is missing and nothing more.
      return await finish(reason.length < 300 && isPlainAbsence(reason) ? `${NOT_FOUND_TEXT} ${reason}` : NOT_FOUND_TEXT, "not_found");
    }
    if (refused === null) buffer.push(raw).forEach(release);
    buffer.flush().forEach(release);

    const issues = describeWithheld(withheld);
    if (!claims) {
      return await finish(withheld.length || !content.trim() ? NOT_VERIFIED_TEXT : content.trim(), "not_found", issues);
    }
    const cited = [...numbering].map(([index, n]) => ({ n, chunk: found.chunks[index - 1]! }));
    await finish(content.trim(), withheld.length ? "partial" : "verified", issues, cited);
  } catch (err) {
    if (signal.aborted || (err instanceof LlmError && err.code === "aborted")) return; // the user left
    const message = err instanceof LlmError ? err.message : "Something went wrong while answering. Please try again.";
    if (!(err instanceof LlmError)) logger.error({ err }, "answering failed");
    await save(userId, conversationId, input.model, message, "error", [], []).catch(() => {});
    emit({ type: "error", message });
  }
}

/**
 * Earlier turns given to the model. Only answers whose every source is still the current
 * version: an answer from a replaced or deleted document must not feed a new one.
 */
function toHistory(messages: MessageDTO[]): HistoryTurn[] {
  const turns: HistoryTurn[] = [];
  for (let i = 1; i < messages.length; i++) {
    const answer = messages[i]!;
    const question = messages[i - 1]!;
    if (answer.role !== "assistant" || question.role !== "user") continue;
    if (answer.verdict === "error" || answer.verdict === "redacted") continue;
    const stale = answer.citations.some((c) => c.state !== "live");
    turns.push({ question: question.content, answer: stale ? "(That answer came from an older version and is out of date.)" : answer.content });
  }
  return turns.slice(-3);
}

async function rewrite(input: AskInput, history: HistoryTurn[]): Promise<string> {
  try {
    const out = await complete({
      apiKey: input.apiKey,
      model: config.UTILITY_MODEL,
      messages: buildRewriteMessages(input.question, history),
      maxTokens: 2000,
      temperature: 0,
      signal: input.signal,
    });
    const line = out.trim().split("\n")[0]?.slice(0, 500);
    if (!line) logger.warn({ model: config.UTILITY_MODEL }, "query rewrite came back empty; searching with the question as asked");
    return line || input.question;
  } catch (err) {
    if (input.signal.aborted) throw err;
    if (err instanceof LlmError && (err.code === "invalid_key" || err.code === "no_credits")) throw err;
    return input.question;
  }
}

async function save(
  userId: string,
  conversationId: string,
  model: string,
  content: string,
  verdict: AnswerVerdict,
  issues: VerificationIssue[],
  cited: Cited[],
): Promise<MessageDTO> {
  return withUser(userId, async (tx) => {
    // A document may have been deleted while the answer was being written. Lock the cited
    // documents so it cannot happen between this check and the insert.
    const ids = [...new Set(cited.map((c) => c.chunk.documentId))];
    const alive = ids.length
      ? new Set((await tx<{ id: string }[]>`select id from documents where id = any(${ids}::uuid[]) for share`).map((r) => r.id))
      : new Set<string>();
    if (ids.some((id) => !alive.has(id))) {
      [content, verdict, issues, cited] = ["", "redacted", [], []];
    }
    const [row] = await tx<{ id: string }[]>`
      insert into messages (conversation_id, user_id, role, content, verdict, issues, model)
      values (${conversationId}, ${userId}, 'assistant', ${content}, ${verdict}, ${tx.json(issues as never)}, ${model})
      returning id`;
    for (const { n, chunk } of cited) {
      // The sub-selects give NULL if the passage was replaced by a new version meanwhile.
      await tx`
        insert into message_citations (message_id, user_id, n, chunk_id, document_id, version_id, document_title, version_no, page_start, page_end)
        values (${row!.id}, ${userId}, ${n}, (select id from chunks where id = ${chunk.id}), ${chunk.documentId},
                ${chunk.versionId}, ${chunk.documentTitle}, ${chunk.versionNo}, ${chunk.pageStart}, ${chunk.pageEnd})`;
    }
    await tx`update conversations set updated_at = now() where id = ${conversationId}`;
    const saved = (await loadMessages(tx, conversationId)).find((m) => m.id === row!.id);
    return saved!;
  });
}
