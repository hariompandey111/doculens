import { toVector, withUser } from "../db/client.js";
import { embedQuery } from "../ingest/embed.js";

export interface RetrievedChunk {
  id: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  versionNo: number;
  pageStart: number | null;
  pageEnd: number | null;
  section: string | null;
  kind: "text" | "table";
  content: string;
  similarity: number | null;
  keywordRank: number | null;
  score: number;
}

export interface RetrievalResult {
  chunks: RetrievedChunk[];
  topSimilarity: number;
  keywordHits: number;
  /** Ready documents searched. Zero means the user has nothing to search yet. */
  documentsSearched: number;
}

const CANDIDATES = 40;
const RRF_K = 60;

/** Keyword query: any of the meaningful words, ranked by how many match and how close. */
export function toKeywordQuery(question: string): string | null {
  const words = (question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1 || /\d/.test(w));
  const unique = [...new Set(words)].slice(0, 30);
  return unique.length ? unique.join(" | ") : null;
}

/**
 * Hybrid search over the user's current document versions: vector similarity (meaning) and
 * full-text search (exact terms: clause numbers, product codes, names), fused with reciprocal
 * rank fusion. The question is embedded with the user's own key. Runs under the user's id, so
 * row-level security also limits it to their rows.
 */
export async function retrieve(
  userId: string,
  apiKey: string,
  query: string,
  opts: { documentIds?: string[]; limit?: number; signal?: AbortSignal } = {},
): Promise<RetrievalResult> {
  const limit = opts.limit ?? 8;
  const vector = toVector(await embedQuery(apiKey, query, opts.signal));
  const keywords = toKeywordQuery(query);
  const docFilter = opts.documentIds?.length ? opts.documentIds : null;

  return withUser(userId, async (tx) => {
    // Iterative scans keep the HNSW index returning enough rows after the per-user filter.
    await tx`set local hnsw.iterative_scan = relaxed_order`;
    await tx`set local hnsw.ef_search = 100`;

    const [counted] = await tx<{ count: number }[]>`
      select count(*)::int as count from documents
       where current_version_id is not null
         and (${docFilter}::uuid[] is null or id = any(${docFilter}::uuid[]))`;
    const documentsSearched = counted?.count ?? 0;
    if (!documentsSearched) return { chunks: [], topSimilarity: 0, keywordHits: 0, documentsSearched };

    const select = tx`
      c.id, c.document_id, c.version_id, d.title as document_title, v.version_no, c.page_start, c.page_end,
      c.section, c.kind, c.content`;
    const fromCurrent = tx`
      from chunks c
      join documents d on d.id = c.document_id and d.current_version_id = c.version_id
      join document_versions v on v.id = c.version_id
     where c.user_id = ${userId}
       and (${docFilter}::uuid[] is null or c.document_id = any(${docFilter}::uuid[]))`;

    const semantic = await tx<(Omit<RetrievedChunk, "keywordRank" | "score"> & { similarity: number })[]>`
      select ${select}, 1 - (c.embedding <=> ${vector}::vector) as similarity
      ${fromCurrent}
      order by c.embedding <=> ${vector}::vector
      limit ${CANDIDATES}`;

    const lexical = keywords
      ? await tx<(Omit<RetrievedChunk, "similarity" | "score"> & { keywordRank: number })[]>`
          select ${select}, ts_rank_cd(c.tsv, to_tsquery('english', ${keywords}), 1) as keyword_rank
          ${fromCurrent}
            and c.tsv @@ to_tsquery('english', ${keywords})
          order by keyword_rank desc
          limit ${CANDIDATES}`
      : [];

    const fused = new Map<string, RetrievedChunk>();
    semantic.forEach((c, i) => {
      fused.set(c.id, { ...c, keywordRank: null, score: 1 / (RRF_K + i + 1) });
    });
    lexical.forEach((c, i) => {
      const existing = fused.get(c.id);
      const s = 1 / (RRF_K + i + 1);
      if (existing) {
        existing.score += s;
        existing.keywordRank = c.keywordRank;
      } else {
        fused.set(c.id, { ...c, similarity: null, score: s });
      }
    });

    const chunks = [...fused.values()].sort((a, b) => b.score - a.score).slice(0, limit);
    return {
      chunks,
      topSimilarity: semantic[0]?.similarity ?? 0,
      keywordHits: lexical.length,
      documentsSearched,
    };
  });
}
