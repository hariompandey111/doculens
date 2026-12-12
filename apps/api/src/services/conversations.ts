import type { AnswerVerdict, CitationDTO, ConversationDTO, MessageDTO, VerificationIssue } from "@doclens/shared";
import { withUser, type Tx } from "../db/client.js";
import { notFound } from "../lib/http.js";

interface MessageRow {
  id: string;
  role: "user" | "assistant";
  content: string;
  verdict: AnswerVerdict | null;
  issues: VerificationIssue[];
  model: string | null;
  createdAt: Date;
}

interface CitationRow {
  messageId: string;
  n: number;
  chunkId: string | null;
  documentId: string | null;
  versionId: string | null;
  documentTitle: string;
  versionNo: number;
  pageStart: number | null;
  pageEnd: number | null;
  currentVersionId: string | null;
}

const toCitation = (c: CitationRow): CitationDTO => ({
  n: c.n,
  chunkId: c.chunkId,
  documentId: c.documentId,
  documentTitle: c.documentTitle,
  versionNo: c.versionNo,
  pageStart: c.pageStart,
  pageEnd: c.pageEnd,
  state: !c.documentId ? "deleted" : c.versionId && c.versionId === c.currentVersionId ? "live" : "superseded",
});

export async function loadMessages(tx: Tx, conversationId: string): Promise<MessageDTO[]> {
  const messages = await tx<MessageRow[]>`
    select id, role, content, verdict, issues, model, created_at from messages
     where conversation_id = ${conversationId} order by created_at, role desc`;
  const citations = await tx<CitationRow[]>`
    select mc.message_id, mc.n, mc.chunk_id, mc.document_id, mc.version_id, mc.document_title, mc.version_no,
           mc.page_start, mc.page_end, d.current_version_id
      from message_citations mc
      join messages m on m.id = mc.message_id
      left join documents d on d.id = mc.document_id
     where m.conversation_id = ${conversationId}
     order by mc.n`;
  return messages.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    verdict: m.verdict,
    issues: m.issues ?? [],
    model: m.model,
    createdAt: m.createdAt.toISOString(),
    citations: citations.filter((c) => c.messageId === m.id).map(toCitation),
  }));
}

export async function listConversations(userId: string): Promise<ConversationDTO[]> {
  const rows = await withUser(userId, (tx) => tx<{ id: string; title: string; createdAt: Date; updatedAt: Date }[]>`
    select id, title, created_at, updated_at from conversations order by updated_at desc limit 100`);
  return rows.map((c) => ({ ...c, createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString() }));
}

export async function getConversation(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const [conversation] = await tx<{ id: string; title: string }[]>`select id, title from conversations where id = ${id}`;
    if (!conversation) throw notFound("Conversation not found.");
    return { conversation, messages: await loadMessages(tx, id) };
  });
}

export async function deleteConversation(userId: string, id: string): Promise<void> {
  await withUser(userId, async (tx) => {
    const res = await tx`delete from conversations where id = ${id}`;
    if (!res.count) throw notFound("Conversation not found.");
  });
}
