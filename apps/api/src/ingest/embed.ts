import { env, pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { config, EMBEDDING } from "../config.js";

/**
 * Local embeddings (bge-small-en-v1.5, 384 dimensions) on the CPU via ONNX Runtime.
 * Document text is never sent to a third party to be embedded. The model files are downloaded
 * once (into the Docker image at build time) and loaded from disk after that.
 */

env.cacheDir = config.MODEL_CACHE_DIR;

let extractor: Promise<FeatureExtractionPipeline> | null = null;

function load(): Promise<FeatureExtractionPipeline> {
  extractor ??= pipeline("feature-extraction", EMBEDDING.model, { dtype: "fp32" }) as Promise<FeatureExtractionPipeline>;
  return extractor;
}

async function embed(texts: string[]): Promise<number[][]> {
  const model = await load();
  const out: number[][] = [];
  const BATCH = 16;
  for (let i = 0; i < texts.length; i += BATCH) {
    const batch = texts.slice(i, i + BATCH);
    // bge uses the [CLS] token as the sentence embedding; normalised so cosine = dot product.
    const tensor = await model(batch, { pooling: "cls", normalize: true });
    out.push(...(tensor.tolist() as number[][]));
    // Give the event loop a turn between batches (health checks, shutdown signals).
    await new Promise((r) => setImmediate(r));
  }
  return out;
}

export function embedPassages(texts: string[]): Promise<number[][]> {
  return embed(texts);
}

export async function embedQuery(query: string): Promise<number[]> {
  const [v] = await embed([EMBEDDING.queryPrefix + query]);
  return v!;
}

/** Loads the model ahead of the first request. */
export async function warmUp(): Promise<void> {
  await embedQuery("warm up");
}
