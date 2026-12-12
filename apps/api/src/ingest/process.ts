import { readFile } from "node:fs/promises";
import { config } from "../config.js";
import { toVector, withUser } from "../db/client.js";
import { HttpError } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { LlmError } from "../llm/openrouter.js";
import { deleteFiles, filePath } from "../services/storage.js";
import { getApiKey } from "../services/users.js";
import { chunkBlocks } from "./chunk.js";
import { EmbeddingError, embedPassages } from "./embed.js";
import { parseFile, scanForFlags } from "./index.js";

/** Matches the attempt limit in claim_next_version(). */
const MAX_ATTEMPTS = 3;
const TRANSIENT = new Set<LlmError["code"]>(["rate_limited", "provider_error", "no_provider"]);

/** Errors whose message is written for the user (shown on the document). */
export class IngestError extends Error {}

interface Claimed {
  id: string;
  documentId: string;
  versionNo: number;
  attempts: number;
  mimeType: string;
  storageKey: string | null;
  title: string;
}

/**
 * Processes one claimed version: parse, chunk, embed, then go live.
 *
 * Going live is one transaction: insert the passages, point the document at this version, mark
 * the previous version superseded and delete its passages. Retrieval only reads passages of a
 * document's current version, so at every instant answers come from exactly one version.
 */
export async function processVersion(versionId: string, userId: string): Promise<void> {
  const log = logger.child({ versionId });
  const v = await withUser(userId, async (tx) => {
    const [row] = await tx<Claimed[]>`
      select v.id, v.document_id, v.version_no, v.attempts, v.mime_type, v.storage_key, d.title
        from document_versions v join documents d on d.id = v.document_id
       where v.id = ${versionId}`;
    return row;
  });
  if (!v) return; // deleted while queued
  const started = Date.now();

  try {
    // Embedding is paid for with the user's key. Claiming skips users without one, but the key
    // may have been removed since: put the version back to wait, without using up an attempt.
    const apiKey = await getApiKey(userId);
    if (!apiKey) {
      await withUser(userId, (tx) => tx`
        update document_versions set status = 'queued', locked_at = null, attempts = greatest(attempts - 1, 0)
         where id = ${v.id}`);
      return;
    }

    if (!v.storageKey) throw new IngestError("The uploaded file is no longer stored. Upload it again.");
    const data = await readFile(filePath(v.storageKey));
    let parsed;
    try {
      parsed = await parseFile(v.mimeType, data);
    } catch (err) {
      throw new IngestError((err as Error).message);
    }
    const chunks = chunkBlocks(parsed.blocks, v.title);
    if (!chunks.length) throw new IngestError("No text could be found in this file.");
    if (chunks.length > config.MAX_CHUNKS_PER_DOCUMENT) {
      throw new IngestError("This document is too long to index. Split it into smaller files and upload them separately.");
    }
    const flags = scanForFlags(parsed.blocks);
    const embeddings = await embedPassages(apiKey, chunks.map((c) => c.searchText));

    const obsoleteFiles = await withUser(userId, async (tx) => {
      const [doc] = await tx<{ currentVersionId: string | null; currentNo: number | null }[]>`
        select d.current_version_id, cv.version_no as current_no
          from documents d left join document_versions cv on cv.id = d.current_version_id
         where d.id = ${v.documentId}
         for update of d`;
      const [still] = await tx`select 1 from document_versions where id = ${v.id}`;
      // Re-indexing the live version in place (migration 003): its summary still holds.
      const reindex = doc?.currentVersionId === v.id;
      if (!doc || !still) return [] as string[]; // deleted while processing

      if (doc.currentNo !== null && doc.currentNo > v.versionNo) {
        // A newer version went live while this one was processing.
        await tx`update document_versions set status = 'superseded', storage_key = null where id = ${v.id}`;
        return v.storageKey ? [v.storageKey] : [];
      }

      for (let i = 0; i < chunks.length; i += 100) {
        await Promise.all(
          chunks.slice(i, i + 100).map((c, j) => tx`
            insert into chunks (user_id, document_id, version_id, ordinal, page_start, page_end, section, kind, content, search_text, embedding)
            values (${userId}, ${v.documentId}, ${v.id}, ${c.ordinal}, ${c.pageStart}, ${c.pageEnd}, ${c.section}, ${c.kind},
                    ${c.content}, ${c.searchText}, ${toVector(embeddings[i + j]!)}::vector)`),
        );
      }

      // Every older version: passages gone, file gone, marked superseded.
      const older = await tx<{ id: string; storageKey: string | null }[]>`
        select id, storage_key from document_versions
         where document_id = ${v.documentId} and version_no < ${v.versionNo}`;
      const olderIds = older.map((o) => o.id);
      if (olderIds.length) {
        await tx`delete from chunks where version_id = any(${olderIds}::uuid[])`;
        await tx`update document_versions set status = 'superseded', storage_key = null where id = any(${olderIds}::uuid[])`;
      }
      await tx`
        update document_versions
           set status = 'ready', error = null, page_count = ${parsed.pageCount}, chunk_count = ${chunks.length},
               warnings = ${tx.json(parsed.warnings)}, ready_at = now()
         where id = ${v.id}`;
      if (reindex) {
        await tx`update documents set flags = ${tx.json(flags)}, updated_at = now() where id = ${v.documentId}`;
      } else {
        await tx`
          update documents
             set current_version_id = ${v.id}, flags = ${tx.json(flags)}, updated_at = now(),
                 summary = null, topics = '[]'::jsonb, suggested_questions = '[]'::jsonb,
                 summary_status = 'pending'
           where id = ${v.documentId}`;
      }
      return older.map((o) => o.storageKey).filter((k): k is string => Boolean(k));
    });
    await deleteFiles(obsoleteFiles);
    log.info({ chunks: chunks.length, pages: parsed.pageCount, ms: Date.now() - started }, "version indexed");
  } catch (err) {
    // OpenRouter busy or down: wait and try again, up to the attempt limit.
    if (err instanceof LlmError && TRANSIENT.has(err.code) && v.attempts < MAX_ATTEMPTS) {
      log.warn({ code: err.code, attempt: v.attempts }, "embedding failed, will retry");
      await withUser(userId, (tx) => tx`
        update document_versions
           set status = 'queued', locked_at = null, error = ${`${err.message} Indexing will try again shortly.`},
               not_before = now() + make_interval(mins => ${v.attempts})
         where id = ${v.id}`);
      return;
    }
    const known = err instanceof IngestError || err instanceof LlmError || err instanceof EmbeddingError || err instanceof HttpError;
    const userMessage = known ? err.message : "Processing failed unexpectedly. Try uploading the file again.";
    if (!known) log.error({ err }, "version processing failed");
    else if (err instanceof LlmError || err instanceof EmbeddingError) log.warn({ code: (err as LlmError).code }, "embedding failed");
    await withUser(userId, (tx) => tx`
      update document_versions set status = 'failed', error = ${userMessage} where id = ${v.id}`);
  }
}
