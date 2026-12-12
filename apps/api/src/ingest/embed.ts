import { EMBEDDING } from "../config.js";
import { createEmbeddings } from "../llm/openrouter.js";

/**
 * Embeddings (bge-m3, 1024 dimensions) from OpenRouter, paid for with the user's own key and
 * routed only to providers that do not collect data, like every other model request.
 *
 * Vectors are checked before they are stored: a provider answering with another model's vectors,
 * or a broken reply, must fail the document rather than put unsearchable passages in the index.
 */

/** A reply that cannot be stored. Not worth retrying: the message is written for the user. */
export class EmbeddingError extends Error {}

function check(vectors: number[][]): number[][] {
  for (const v of vectors) {
    if (v.length !== EMBEDDING.dimensions || !v.every(Number.isFinite)) {
      throw new EmbeddingError("The embedding provider returned vectors of an unexpected size. Try again later.");
    }
  }
  return vectors;
}

export async function embedPassages(apiKey: string, texts: string[], signal?: AbortSignal): Promise<number[][]> {
  const batches: string[][] = [];
  for (let i = 0; i < texts.length; i += EMBEDDING.batchSize) batches.push(texts.slice(i, i + EMBEDDING.batchSize));

  const results: number[][][] = new Array(batches.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < batches.length) {
      const i = next++;
      try {
        results[i] = check(await createEmbeddings({ apiKey, model: EMBEDDING.model, input: batches[i]!, signal }));
      } catch (err) {
        failed = true; // the other workers stop after their current request, so no more is spent
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(EMBEDDING.concurrency, batches.length) }, worker));
  return results.flat();
}

export async function embedQuery(apiKey: string, query: string, signal?: AbortSignal): Promise<number[]> {
  const [v] = check(await createEmbeddings({ apiKey, model: EMBEDDING.model, input: [query], signal }));
  return v!;
}
