import type { ChatStreamEvent } from "@doclens/shared";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    /** Extra fields from the error body, e.g. which document an upload looks like. */
    public details: Record<string, string> = {},
  ) {
    super(message);
  }
}

async function toError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as ({ error?: string; code?: string } & Record<string, string>) | null;
  return new ApiError(body?.error ?? "The server could not be reached. Try again.", res.status, body?.code, body ?? {});
}

export async function api<T = void>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const form = options.body instanceof FormData;
  const res = await fetch(path, {
    method: options.method ?? "GET",
    headers: options.body !== undefined && !form ? { "Content-Type": "application/json" } : undefined,
    body: options.body === undefined ? undefined : form ? (options.body as FormData) : JSON.stringify(options.body),
  });
  if (!res.ok) throw await toError(res);
  if (res.status === 204 || res.status === 202) return undefined as T;
  return (await res.json()) as T;
}

export const fetcher = <T>(path: string) => api<T>(path);

/** Posts a question and calls onEvent for each server-sent event of the answer. */
export async function streamChat(
  body: { question: string; conversationId?: string; documentIds?: string[] },
  onEvent: (event: ChatStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) throw await toError(res);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let finished = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (!block.startsWith("data: ")) continue;
      const event = JSON.parse(block.slice(6)) as ChatStreamEvent;
      finished ||= event.type === "done" || event.type === "error";
      onEvent(event);
    }
  }
  if (!finished) throw new ApiError("The connection dropped before the answer finished.", 0);
}
