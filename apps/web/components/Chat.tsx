"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import type { ChatStreamEvent, CitationDTO, ConversationDTO, DocumentDTO, MessageDTO } from "@doclens/shared";
import { api, ApiError, fetcher, streamChat } from "@/lib/api";
import { useShell } from "./AppShell";
import { Markdown } from "./Markdown";
import { Message } from "./Message";
import { SourcePanel } from "./SourcePanel";
import { Button, ErrorNote } from "./ui";

const STAGES = {
  rewriting: "Reading the conversation…",
  searching: "Searching your documents…",
  answering: "Writing and checking each statement…",
  verifying: "Checking sources…",
};

interface Pending {
  question: string;
  text: string;
  status: string;
}

export function Chat({ initialId }: { initialId?: string }) {
  const { user } = useShell();
  const { mutate } = useSWRConfig();
  const [conversationId, setConversationId] = useState(initialId);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState("");
  const [question, setQuestion] = useState("");
  const [scope, setScope] = useState<string[]>([]);
  const [source, setSource] = useState<CitationDTO | null>(null);
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const key = conversationId ? `/api/conversations/${conversationId}` : null;
  const conversation = useSWR<{ messages: MessageDTO[] }>(key, fetcher, { shouldRetryOnError: false });
  const documents = useSWR<{ documents: DocumentDTO[] }>("/api/documents", fetcher);
  const messages = conversation.data?.messages ?? [];
  const ready = (documents.data?.documents ?? []).filter((d) => d.currentVersion);
  const selected = scope.filter((id) => ready.some((d) => d.id === id));

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pending?.text, pending?.status]);

  async function ask(text: string) {
    const q = text.trim();
    if (!q || pending) return;
    setError("");
    setQuestion("");
    setPending({ question: q, text: "", status: STAGES.searching });
    const controller = new AbortController();
    abort.current = controller;
    let id = conversationId;

    const onEvent = (event: ChatStreamEvent) => {
      if (event.type === "meta") {
        id = event.conversationId;
        // Keep the address bar in step without remounting the screen mid-answer.
        window.history.replaceState(null, "", `/chat/${id}`);
      } else if (event.type === "status") {
        setPending((p) => p && { ...p, status: STAGES[event.stage] });
      } else if (event.type === "delta") {
        setPending((p) => p && { ...p, text: p.text + event.text });
      } else if (event.type === "error") {
        setError(event.message);
      }
    };

    try {
      await streamChat({ question: q, conversationId, documentIds: selected.length ? selected : undefined }, onEvent, controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError((err as Error).message);
        if (err instanceof ApiError && !id) setQuestion(q);
      }
    }
    // Show the saved messages (with their citations) in place of the live ones.
    if (id) {
      await mutate(`/api/conversations/${id}`);
      setConversationId(id);
    }
    setPending(null);
    void mutate("/api/conversations");
  }

  const suggestions = (selected.length ? ready.filter((d) => selected.includes(d.id)) : ready)
    .flatMap((d) => d.suggestedQuestions.slice(0, 2))
    .slice(0, 4);

  return (
    <div className="flex h-full">
      <ConversationList activeId={conversationId} />
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="mx-auto max-w-3xl space-y-4 p-4">
            {!user.hasApiKey && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Add your OpenRouter API key in{" "}
                <Link href="/settings" className="font-medium underline">
                  Settings
                </Link>{" "}
                to start asking questions.
              </p>
            )}
            {!messages.length && !pending && (
              <div className="pt-10 text-center">
                <h1 className="text-xl font-semibold">Ask your documents</h1>
                <p className="mt-1 text-sm text-stone-600">
                  Answers use only what is in your files and link to the exact passage. If it is not there, you will be told.
                </p>
                {documents.data && !ready.length && (
                  <p className="mt-4 text-sm">
                    <Link href="/documents" className="font-medium text-indigo-700 underline">
                      Upload a document
                    </Link>{" "}
                    to get started.
                  </p>
                )}
                <div className="mt-6 flex flex-col items-center gap-2">
                  {suggestions.map((s) => (
                    <Button key={s} onClick={() => ask(s)} disabled={!user.hasApiKey}>
                      {s}
                    </Button>
                  ))}
                </div>
              </div>
            )}
            {conversation.error && <ErrorNote>{(conversation.error as Error).message}</ErrorNote>}
            {messages.map((m) => (
              <Message key={m.id} message={m} onCite={setSource} />
            ))}
            {pending && (
              <>
                <div className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-2xl bg-indigo-600 px-4 py-2 text-sm text-white">
                  {pending.question}
                </div>
                <div className="space-y-2 rounded-lg border border-stone-200 bg-white px-4 py-3" aria-live="polite">
                  {pending.text && <Markdown text={pending.text} onCite={() => {}} />}
                  <p className="animate-pulse text-xs text-stone-500">{pending.status}</p>
                </div>
              </>
            )}
            <ErrorNote>{error}</ErrorNote>
            <div ref={bottom} />
          </div>
        </div>

        <form
          className="border-t border-stone-200 bg-white p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
        >
          <div className="mx-auto max-w-3xl space-y-2">
            {ready.length > 1 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-stone-600">
                  Searching {selected.length ? `${selected.length} of ${ready.length} documents` : `all ${ready.length} documents`}
                </summary>
                <div className="mt-2 flex max-h-32 flex-col gap-1 overflow-auto">
                  {ready.map((d) => (
                    <label key={d.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={selected.includes(d.id)}
                        onChange={(e) => setScope(e.target.checked ? [...selected, d.id] : selected.filter((x) => x !== d.id))}
                      />
                      {d.title}
                    </label>
                  ))}
                </div>
              </details>
            )}
            <div className="flex items-end gap-2">
              <textarea
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void ask(question);
                  }
                }}
                rows={2}
                maxLength={2000}
                placeholder="Ask a question about your documents"
                aria-label="Question"
                className="min-w-0 flex-1 resize-none rounded-md border border-stone-300 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
              />
              {pending ? (
                <Button onClick={() => abort.current?.abort()}>Stop</Button>
              ) : (
                <Button type="submit" variant="primary" disabled={!question.trim() || !user.hasApiKey}>
                  Ask
                </Button>
              )}
            </div>
          </div>
        </form>
      </section>
      {source && <SourcePanel citation={source} onClose={() => setSource(null)} />}
    </div>
  );
}

function ConversationList({ activeId }: { activeId?: string }) {
  const { mutate } = useSWRConfig();
  const { data } = useSWR<{ conversations: ConversationDTO[] }>("/api/conversations", fetcher);

  async function remove(id: string) {
    await api(`/api/conversations/${id}`, { method: "DELETE" });
    if (id === activeId) window.location.assign("/");
    else await mutate("/api/conversations");
  }

  return (
    <nav aria-label="Past conversations" className="hidden w-60 shrink-0 overflow-auto border-r border-stone-200 bg-white p-2 md:block">
      <p className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-stone-500">Conversations</p>
      {data && !data.conversations.length && <p className="px-2 py-1 text-sm text-stone-500">None yet.</p>}
      <ul>
        {data?.conversations.map((c) => (
          <li key={c.id} className={`group flex items-center rounded-md ${c.id === activeId ? "bg-indigo-50" : "hover:bg-stone-100"}`}>
            <Link href={`/chat/${c.id}`} className="min-w-0 flex-1 truncate px-2 py-1.5 text-sm">
              {c.title}
            </Link>
            <button
              type="button"
              onClick={() => remove(c.id)}
              aria-label={`Delete conversation ${c.title}`}
              className="px-2 text-stone-400 opacity-0 hover:text-red-700 focus:opacity-100 group-hover:opacity-100"
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
