import { config } from "../config.js";
import { HttpError } from "../lib/http.js";

/**
 * Minimal OpenRouter client (OpenAI-compatible chat completions), written against fetch so
 * that streaming and mid-stream errors are handled explicitly.
 *
 * Every request asks OpenRouter to route only to providers that do not collect or train on
 * prompts (provider.data_collection = "deny"): users' documents are sent here, so this is
 * part of the privacy promise, not an option.
 */

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  /** JSON-schema structured output. */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  signal?: AbortSignal;
}

export class LlmError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: "invalid_key" | "no_credits" | "rate_limited" | "no_provider" | "provider_error" | "aborted",
  ) {
    super(message);
  }
}

const PROVIDER_PREFS = { data_collection: "deny" as const };

function body(req: ChatRequest, stream: boolean) {
  return JSON.stringify({
    model: req.model,
    messages: req.messages,
    stream,
    // A ceiling, not a target. Reasoning models count their thinking against it, so a tight
    // limit gives an empty or cut-off reply.
    max_tokens: req.maxTokens ?? 4096,
    temperature: req.temperature ?? 0.1,
    provider: req.jsonSchema ? { ...PROVIDER_PREFS, require_parameters: true } : PROVIDER_PREFS,
    ...(req.jsonSchema
      ? { response_format: { type: "json_schema", json_schema: { name: req.jsonSchema.name, strict: true, schema: req.jsonSchema.schema } } }
      : {}),
  });
}

function headers(apiKey: string) {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "X-Title": "DocLens",
  };
}

function toLlmError(status: number, message: string): LlmError {
  if (status === 401) return new LlmError("Your OpenRouter key was rejected. Check it in Settings.", status, "invalid_key");
  if (status === 402) return new LlmError("Your OpenRouter account is out of credits.", status, "no_credits");
  if (status === 403) return new LlmError(`OpenRouter refused the request: ${message}`, status, "no_credits");
  if (status === 429) return new LlmError("OpenRouter is rate-limiting this key. Try again in a moment.", status, "rate_limited");
  if (status === 404) return new LlmError(`No privacy-respecting provider is available for this model right now: ${message}`, status, "no_provider");
  return new LlmError(`The model provider failed: ${message}`, status, "provider_error");
}

async function failure(res: Response): Promise<LlmError> {
  let message = res.statusText;
  try {
    const json = (await res.json()) as { error?: { message?: string } };
    message = json.error?.message ?? message;
  } catch {
    /* body was not JSON */
  }
  return toLlmError(res.status, message);
}

export async function complete(req: ChatRequest): Promise<string> {
  const res = await fetch(`${config.OPENROUTER_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: headers(req.apiKey),
    body: body(req, false),
    signal: req.signal,
  });
  if (!res.ok) throw await failure(res);
  const json = (await res.json()) as {
    error?: { code?: number; message?: string };
    choices?: { message?: { content?: string | null } }[];
  };
  if (json.error) throw toLlmError(json.error.code ?? 502, json.error.message ?? "unknown error");
  return json.choices?.[0]?.message?.content ?? "";
}

/** Streams text deltas. Throws LlmError for errors before or during the stream. */
export async function* streamCompletion(req: ChatRequest): AsyncGenerator<string> {
  let res: Response;
  try {
    res = await fetch(`${config.OPENROUTER_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: headers(req.apiKey),
      body: body(req, true),
      signal: req.signal,
    });
  } catch (err) {
    if (req.signal?.aborted) throw new LlmError("Request cancelled.", 499, "aborted");
    throw new LlmError(`Could not reach OpenRouter: ${(err as Error).message}`, 502, "provider_error");
  }
  if (!res.ok || !res.body) throw await failure(res);

  const decoder = new TextDecoder();
  let buffer = "";
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(part, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      // Blank lines separate events; lines starting with ":" are keep-alive comments.
      if (!line || line.startsWith(":") || !line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      let chunk: {
        error?: { code?: number; message?: string };
        choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
      };
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      if (chunk.error) throw toLlmError(chunk.error.code ?? 502, chunk.error.message ?? "stream error");
      const text = chunk.choices?.[0]?.delta?.content;
      if (text) yield text;
    }
  }
}

/** Checks a key against OpenRouter before we store it. */
export async function checkApiKey(apiKey: string): Promise<{ label: string | null; limitRemaining: number | null }> {
  let res: Response;
  try {
    res = await fetch(`${config.OPENROUTER_BASE_URL}/key`, { headers: { Authorization: `Bearer ${apiKey}` } });
  } catch {
    throw new HttpError(502, "Could not reach OpenRouter to check the key. Try again.", "provider_unreachable");
  }
  if (res.status === 401 || res.status === 403) throw new HttpError(400, "OpenRouter did not accept this key.", "invalid_key");
  if (!res.ok) throw new HttpError(502, `OpenRouter answered ${res.status} while checking the key.`, "provider_error");
  const json = (await res.json()) as { data?: { label?: string | null; limit_remaining?: number | null } };
  return { label: json.data?.label ?? null, limitRemaining: json.data?.limit_remaining ?? null };
}
