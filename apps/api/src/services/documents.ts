import { createHash, randomUUID } from "node:crypto";
import type { DocumentDetailDTO, DocumentDTO, DocumentVersionDTO, SourcePassageDTO } from "@doclens/shared";
import { config } from "../config.js";
import { withUser, type Tx } from "../db/client.js";
import { badRequest, HttpError, notFound } from "../lib/http.js";
import { detectType } from "../ingest/index.js";
import { KEY_REJECTED, NO_CREDITS } from "../llm/openrouter.js";
import { nameKey } from "./names.js";
import { deleteFiles, saveFile, storageKeyFor } from "./storage.js";
import { KEY_UNREADABLE } from "./users.js";

interface VersionRow {
  id: string;
  documentId: string;
  versionNo: number;
  filename: string;
  mimeType: string;
  sizeBytes: string; // bigint arrives as a string
  status: DocumentVersionDTO["status"];
  error: string | null;
  pageCount: number | null;
  chunkCount: number | null;
  warnings: string[];
  createdAt: Date;
  readyAt: Date | null;
  storageKey: string | null;
  sha256: string;
}

interface DocumentRow {
  id: string;
  title: string;
  currentVersionId: string | null;
  summary: string | null;
  topics: string[];
  suggestedQuestions: string[];
  summaryStatus: DocumentDTO["summaryStatus"];
  flags: string[];
  createdAt: Date;
  updatedAt: Date;
}

const toVersionDTO = (v: VersionRow): DocumentVersionDTO => ({
  id: v.id,
  versionNo: v.versionNo,
  filename: v.filename,
  mimeType: v.mimeType,
  sizeBytes: Number(v.sizeBytes),
  status: v.status,
  error: v.error,
  pageCount: v.pageCount,
  chunkCount: v.chunkCount,
  warnings: v.warnings ?? [],
  createdAt: v.createdAt.toISOString(),
  readyAt: v.readyAt?.toISOString() ?? null,
});

function toDocumentDTO(d: DocumentRow, versions: VersionRow[]): DocumentDTO {
  const current = versions.find((v) => v.id === d.currentVersionId) ?? null;
  const currentNo = current?.versionNo ?? 0;
  // The newest version that is not live yet: still processing, or failed.
  const pending =
    versions
      .filter((v) => v.versionNo > currentNo && v.status !== "superseded")
      .sort((a, b) => b.versionNo - a.versionNo)[0] ?? null;
  return {
    id: d.id,
    title: d.title,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
    currentVersion: current ? toVersionDTO(current) : null,
    pendingVersion: pending ? toVersionDTO(pending) : null,
    summary: d.summary,
    topics: d.topics ?? [],
    suggestedQuestions: d.suggestedQuestions ?? [],
    summaryStatus: d.summaryStatus,
    flags: d.flags ?? [],
  };
}

const VERSION_COLUMNS = (tx: Tx) => tx`
  id, document_id, version_no, filename, mime_type, size_bytes, status, error, page_count,
  chunk_count, warnings, created_at, ready_at, storage_key, sha256`;

export async function listDocuments(userId: string): Promise<DocumentDTO[]> {
  return withUser(userId, async (tx) => {
    const docs = await tx<DocumentRow[]>`select * from documents order by updated_at desc`;
    const versions = await tx<VersionRow[]>`select ${VERSION_COLUMNS(tx)} from document_versions`;
    const byDoc = new Map<string, VersionRow[]>();
    for (const v of versions) byDoc.set(v.documentId, [...(byDoc.get(v.documentId) ?? []), v]);
    return docs.map((d) => toDocumentDTO(d, byDoc.get(d.id) ?? []));
  });
}

export async function getDocument(userId: string, documentId: string): Promise<DocumentDetailDTO> {
  return withUser(userId, async (tx) => {
    const [doc] = await tx<DocumentRow[]>`select * from documents where id = ${documentId}`;
    if (!doc) throw notFound("Document not found.");
    const versions = await tx<VersionRow[]>`
      select ${VERSION_COLUMNS(tx)} from document_versions where document_id = ${documentId} order by version_no desc`;
    return { ...toDocumentDTO(doc, versions), versions: versions.map(toVersionDTO) };
  });
}

export interface UploadedFile {
  originalname: string;
  buffer: Buffer;
}

function cleanFilename(name: string): string {
  return name.replace(/[\u0000-\u001f\\/]/g, "_").slice(0, 200) || "document";
}

/** The filename without its extension or a trailing version marker: the version is shown separately. */
function titleFromFilename(filename: string): string {
  const base = filename.replace(/\.[A-Za-z0-9]{1,8}$/, "").replace(/[_]+/g, " ").trim();
  return base.replace(/[\s-]*(\bv|\bver|\bversion|\brev)\.?\s*\d+(\.\d+)*$/i, "").trim() || base || filename;
}

function validate(file: UploadedFile) {
  const filename = cleanFilename(file.originalname);
  if (!file.buffer.length) throw badRequest("The file is empty.");
  const mime = detectType(filename, file.buffer);
  if (!mime) {
    throw badRequest("Only PDF, Word (.docx), Markdown and plain-text files are supported, and the file must match its extension.", "unsupported_type");
  }
  const sha256 = createHash("sha256").update(file.buffer).digest("hex");
  return { filename, mime, sha256 };
}

/**
 * Stops the two ways an old copy ends up answering questions next to a new one: the same file
 * twice, or a newer version uploaded as a separate document.
 */
async function checkForEarlierCopy(tx: Tx, filename: string, sha256: string, keepBoth: boolean) {
  const existing = await tx<{ documentId: string; title: string; filename: string; sha256: string }[]>`
    select d.id as document_id, d.title, v.filename, v.sha256
      from documents d join document_versions v on v.document_id = d.id
     where v.status <> 'superseded'
     order by d.updated_at desc`;
  const same = existing.find((e) => e.sha256 === sha256);
  if (same) {
    throw new HttpError(409, `This exact file is already uploaded as "${same.title}".`, "duplicate", { documentId: same.documentId });
  }
  if (keepBoth) return;
  const key = nameKey(filename);
  const similar = existing.find((e) => nameKey(e.filename) === key);
  if (similar) {
    throw new HttpError(409, `This looks like a newer version of "${similar.title}".`, "possible_new_version", {
      documentId: similar.documentId,
      title: similar.title,
    });
  }
}

/** Creates a document and queues version 1 for processing. */
export async function createDocument(userId: string, file: UploadedFile, options: { keepBoth?: boolean } = {}): Promise<DocumentDTO> {
  const { filename, mime, sha256 } = validate(file);
  const versionId = randomUUID();
  const key = storageKeyFor(userId, versionId);
  await saveFile(key, file.buffer);
  try {
    const documentId = await withUser(userId, async (tx) => {
      const [counted] = await tx<{ count: number }[]>`select count(*)::int as count from documents`;
      if ((counted?.count ?? 0) >= config.MAX_DOCUMENTS_PER_USER) {
        throw new HttpError(400, `You can keep up to ${config.MAX_DOCUMENTS_PER_USER} documents. Delete some to upload more.`, "too_many_documents");
      }
      await checkForEarlierCopy(tx, filename, sha256, options.keepBoth ?? false);
      const [doc] = await tx<{ id: string }[]>`
        insert into documents (user_id, title) values (${userId}, ${titleFromFilename(filename)}) returning id`;
      await tx`
        insert into document_versions (id, document_id, user_id, version_no, filename, mime_type, size_bytes, sha256, storage_key)
        values (${versionId}, ${doc!.id}, ${userId}, 1, ${filename}, ${mime}, ${file.buffer.length}, ${sha256}, ${key})`;
      return doc!.id;
    });
    return getDocument(userId, documentId);
  } catch (err) {
    await deleteFiles([key]);
    throw err;
  }
}

/**
 * Uploads a new version of an existing document. The current version keeps answering until the
 * new one is fully indexed; then the worker switches over in one transaction and removes the
 * old version's passages and file. Answers never mix two versions.
 */
export async function addVersion(userId: string, documentId: string, file: UploadedFile): Promise<DocumentDTO> {
  const { filename, mime, sha256 } = validate(file);
  const versionId = randomUUID();
  const key = storageKeyFor(userId, versionId);
  await saveFile(key, file.buffer);
  let dropped: string[] = [];
  try {
    dropped = await withUser(userId, async (tx) => {
      const [doc] = await tx<{ id: string; currentVersionId: string | null }[]>`
        select id, current_version_id from documents where id = ${documentId} for update`;
      if (!doc) throw notFound("Document not found.");
      const versions = await tx<VersionRow[]>`
        select ${VERSION_COLUMNS(tx)} from document_versions where document_id = ${documentId} order by version_no desc`;
      const current = versions.find((v) => v.id === doc.currentVersionId);
      if (current && current.sha256 === sha256) {
        throw badRequest("This file is identical to the current version.", "same_as_current");
      }
      const nextNo = (versions[0]?.versionNo ?? 0) + 1;
      // Older uploads still waiting in the queue are skipped: only the newest one matters.
      const skipped = await tx<{ storageKey: string | null }[]>`
        select storage_key from document_versions
         where document_id = ${documentId} and status in ('queued', 'failed')`;
      await tx`
        update document_versions set status = 'superseded', storage_key = null,
               error = 'Replaced by a newer upload before it was processed.'
         where document_id = ${documentId} and status in ('queued', 'failed')`;
      await tx`
        insert into document_versions (id, document_id, user_id, version_no, filename, mime_type, size_bytes, sha256, storage_key)
        values (${versionId}, ${documentId}, ${userId}, ${nextNo}, ${filename}, ${mime}, ${file.buffer.length}, ${sha256}, ${key})`;
      await tx`update documents set updated_at = now() where id = ${documentId}`;
      return skipped.map((s) => s.storageKey).filter((k): k is string => Boolean(k));
    });
  } catch (err) {
    await deleteFiles([key]);
    throw err;
  }
  await deleteFiles(dropped);
  return getDocument(userId, documentId);
}

/**
 * Deletes a document: its file, every version, every passage and embedding. Answers that cited
 * it are redacted too, because they contain text taken from it; the user's questions stay.
 */
export async function deleteDocument(userId: string, documentId: string): Promise<void> {
  const keys = await withUser(userId, async (tx) => {
    const [doc] = await tx<{ id: string }[]>`select id from documents where id = ${documentId} for update`;
    if (!doc) throw notFound("Document not found.");
    const files = await tx<{ storageKey: string }[]>`
      select storage_key from document_versions where document_id = ${documentId} and storage_key is not null`;
    await redactAnswersCiting(tx, documentId);
    await tx`delete from documents where id = ${documentId}`;
    return files.map((f) => f.storageKey);
  });
  await deleteFiles(keys);
}

async function redactAnswersCiting(tx: Tx, documentId: string): Promise<void> {
  const ids = (await tx<{ messageId: string }[]>`
    select distinct message_id from message_citations where document_id = ${documentId}`).map((r) => r.messageId);
  if (!ids.length) return;
  await tx`
    update messages set content = '', verdict = 'redacted', issues = '[]'::jsonb
     where id = any(${ids}::uuid[])`;
  await tx`delete from message_citations where message_id = any(${ids}::uuid[])`;
}

export async function renameDocument(userId: string, documentId: string, title: string): Promise<DocumentDTO> {
  await withUser(userId, async (tx) => {
    const res = await tx`update documents set title = ${title}, updated_at = now() where id = ${documentId}`;
    if (!res.count) throw notFound("Document not found.");
  });
  return getDocument(userId, documentId);
}

export async function getCurrentFile(userId: string, documentId: string) {
  return withUser(userId, async (tx) => {
    const [row] = await tx<{ storageKey: string | null; filename: string; mimeType: string }[]>`
      select v.storage_key, v.filename, v.mime_type
        from documents d join document_versions v on v.id = d.current_version_id
       where d.id = ${documentId}`;
    if (!row?.storageKey) throw notFound("No readable version of this document yet.");
    return row as { storageKey: string; filename: string; mimeType: string };
  });
}

/** A cited passage, for the source viewer. Only passages of current versions exist. */
export async function getPassage(userId: string, chunkId: string): Promise<SourcePassageDTO> {
  return withUser(userId, async (tx) => {
    const [row] = await tx<(Omit<SourcePassageDTO, "chunkId"> & { id: string })[]>`
      select c.id, c.document_id, d.title as document_title, v.version_no, c.page_start, c.page_end,
             c.section, c.kind, c.content, v.mime_type
        from chunks c
        join documents d on d.id = c.document_id
        join document_versions v on v.id = c.version_id
       where c.id = ${chunkId}`;
    if (!row) throw new HttpError(404, "This passage no longer exists: its document was deleted or replaced by a newer version.", "passage_gone");
    const { id, ...rest } = row;
    return { chunkId: id, ...rest };
  });
}

/** Queues summaries for documents that do not have one (e.g. uploaded before a key was saved). */
export async function requestPendingSummaries(userId: string): Promise<void> {
  await withUser(userId, async (tx) => {
    await tx`
      update documents set summary_status = 'pending'
       where summary_status in ('none', 'failed') and current_version_id is not null`;
  });
}

export async function requestSummary(userId: string, documentId: string): Promise<void> {
  await withUser(userId, async (tx) => {
    const res = await tx`
      update documents set summary_status = 'pending'
       where id = ${documentId} and current_version_id is not null and summary_status <> 'running'`;
    if (!res.count) throw badRequest("This document cannot be summarised right now.");
  });
}

/**
 * After a key is saved: queues again every version that failed because of the key (rejected,
 * unreadable, out of credits), so the user does not have to retry each document.
 */
export async function retryKeyFailures(userId: string): Promise<void> {
  const reasons = [KEY_REJECTED, NO_CREDITS, KEY_UNREADABLE];
  await withUser(userId, (tx) => tx`
    update document_versions set status = 'queued', error = null, attempts = 0, locked_at = null
     where status = 'failed' and storage_key is not null and error = any(${reasons}::text[])`);
}

/** Retries a failed version with the same file. */
export async function retryVersion(userId: string, documentId: string, versionId: string): Promise<DocumentDTO> {
  await withUser(userId, async (tx) => {
    const res = await tx`
      update document_versions set status = 'queued', error = null, attempts = 0, locked_at = null
       where id = ${versionId} and document_id = ${documentId} and status = 'failed' and storage_key is not null`;
    if (!res.count) throw badRequest("Only a failed upload whose file is still stored can be retried. Upload the file again.");
  });
  return getDocument(userId, documentId);
}
