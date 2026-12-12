"use client";

import { ArrowUp, BadgeCheck, ChevronDown, FileText, KeyRound, Lock, SearchX, Sparkles, Square, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import type { ChatStreamEvent, CitationDTO, DocumentDTO, MessageDTO } from "@doclens/shared";
import { ApiError, fetcher, streamChat } from "@/lib/api";
import { useShell } from "./AppShell";
import { Markdown } from "./Markdown";
import { AssistantFrame, Message, UserBubble } from "./Message";
import { SourcePanel } from "./SourcePanel";
import { ErrorNote, TypingDots } from "./ui";

const STAGES = {
  rewriting: "Reading the conversation",
  searching: "Searching your documents",
  answering: "Writing and checking each statement",
  verifying: "Checking sources",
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
  const box = useRef<HTMLTextAreaElement>(null);

  const key = conversationId ? `/api/conversations/${conversationId}` : null;
  const conversation = useSWR<{ messages: MessageDTO[] }>(key, fetcher, { shouldRetryOnError: false });
  const documents = useSWR<{ documents: DocumentDTO[] }>("/api/documents", fetcher);
  const messages = conversation.data?.messages ?? [];
  const ready = (documents.data?.documents ?? []).filter((d) => d.currentVersion);
  const selected = scope.filter((id) => ready.some((d) => d.id === id));

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    // A suggested question handed over from the documents page.
    const q = new URLSearchParams(window.location.search).get("q");
    if (q && !initialId) {
      setQuestion(q);
      window.history.replaceState(null, "", "/");
      box.current?.focus();
    }
  }, [initialId]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages.length, pending?.text, pending?.status]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [question]);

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
  const empty = !messages.length && !pending && !conversation.isLoading;

  return (
    <div className="flex h-full">
      <section className="paper-grain flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
            {!user.hasApiKey && (
              <Link
                href="/settings"
                className="mb-6 flex items-center gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200/80 transition hover:bg-amber-100/60"
              >
                <KeyRound className="size-4 shrink-0" aria-hidden />
                <span className="flex-1">
                  Add your OpenRouter API key in <strong className="font-semibold">Settings</strong> to index your documents and start asking questions.
                </span>
                <span aria-hidden>→</span>
              </Link>
            )}

            {empty && <EmptyState ready={ready.length} loaded={!!documents.data} suggestions={suggestions} canAsk={user.hasApiKey} onAsk={ask} />}

            {conversation.error && <ErrorNote>{(conversation.error as Error).message}</ErrorNote>}
            <div className="space-y-6">
              {messages.map((m) => (
                <Message key={m.id} message={m} onCite={setSource} />
              ))}
              {pending && (
                <>
                  <UserBubble>{pending.question}</UserBubble>
                  <AssistantFrame>
                    <div aria-live="polite">
                      {pending.text && <Markdown text={pending.text} onCite={() => {}} />}
                      <p className={`flex items-center gap-2.5 text-[13px] text-ink-500 ${pending.text ? "mt-3" : ""}`}>
                        <TypingDots />
                        {pending.status}…
                      </p>
                    </div>
                  </AssistantFrame>
                </>
              )}
              <ErrorNote>{error}</ErrorNote>
            </div>
            <div ref={bottom} className="h-4" />
          </div>
        </div>

        <div className="px-4 pb-4 sm:px-6 sm:pb-6">
          <form
            className="mx-auto max-w-3xl"
            onSubmit={(e) => {
              e.preventDefault();
              void ask(question);
            }}
          >
            <div className="rounded-2xl bg-white p-2 shadow-lift ring-1 ring-ink-200/80 transition focus-within:ring-2 focus-within:ring-iris-400">
              <textarea
                ref={box}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void ask(question);
                  }
                }}
                rows={1}
                maxLength={2000}
                placeholder={ready.length ? "Ask a question about your documents…" : "Upload a document, then ask about it…"}
                aria-label="Question"
                className="block max-h-[200px] min-h-[44px] w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-[15px] text-ink-950 outline-none placeholder:text-ink-400"
              />
              <div className="flex items-center gap-2 px-1 pt-1">
                <ScopePicker ready={ready} selected={selected} onChange={setScope} />
                <span className="ml-auto hidden text-[11px] text-ink-400 sm:inline">Enter to ask · Shift + Enter for a new line</span>
                {pending ? (
                  <button
                    type="button"
                    onClick={() => abort.current?.abort()}
                    aria-label="Stop"
                    className="ml-auto grid size-9 place-items-center rounded-xl bg-ink-950 text-white transition hover:bg-ink-700 sm:ml-0"
                  >
                    <Square className="size-3.5 fill-current" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    aria-label="Ask"
                    disabled={!question.trim() || !user.hasApiKey}
                    className="ml-auto grid size-9 place-items-center rounded-xl bg-iris-600 text-white shadow-[0_1px_2px_rgb(42_31_115/0.3)] transition hover:bg-iris-700 disabled:bg-ink-200 disabled:text-ink-400 disabled:shadow-none sm:ml-0"
                  >
                    <ArrowUp className="size-4" strokeWidth={2.5} />
                  </button>
                )}
              </div>
            </div>
            <p className="mt-2 text-center text-[11px] text-ink-400">Answers use only your documents. Statements that can&apos;t be traced to a passage are left out.</p>
          </form>
        </div>
      </section>
      {source && <SourcePanel citation={source} onClose={() => setSource(null)} />}
    </div>
  );
}

function ScopePicker({ ready, selected, onChange }: { ready: DocumentDTO[]; selected: string[]; onChange: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  if (ready.length < 2) {
    return ready.length ? (
      <span className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs text-ink-500">
        <FileText className="size-3.5" aria-hidden /> 1 document
      </span>
    ) : null;
  }
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-ink-700 transition hover:bg-ink-100"
      >
        <FileText className="size-3.5 text-ink-500" aria-hidden />
        {selected.length ? `${selected.length} of ${ready.length} documents` : `All ${ready.length} documents`}
        <ChevronDown className={`size-3.5 text-ink-400 transition ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute bottom-10 left-0 z-20 w-72 animate-rise rounded-xl bg-white p-1.5 shadow-lift ring-1 ring-ink-200">
            <p className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold tracking-[0.08em] text-ink-400 uppercase">Search in</p>
            <div className="max-h-60 overflow-y-auto">
              {ready.map((d) => (
                <label key={d.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-ink-900 hover:bg-ink-50">
                  <input
                    type="checkbox"
                    className="size-4 accent-iris-600"
                    checked={selected.includes(d.id)}
                    onChange={(e) => onChange(e.target.checked ? [...selected, d.id] : selected.filter((x) => x !== d.id))}
                  />
                  <span className="truncate">{d.title}</span>
                </label>
              ))}
            </div>
            {selected.length > 0 && (
              <button type="button" onClick={() => onChange([])} className="mt-1 w-full rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-iris-700 hover:bg-iris-50">
                Search all documents
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function EmptyState({
  ready,
  loaded,
  suggestions,
  canAsk,
  onAsk,
}: {
  ready: number;
  loaded: boolean;
  suggestions: string[];
  canAsk: boolean;
  onAsk: (q: string) => void;
}) {
  return (
    <div className="animate-rise pt-[8vh] text-center">
      <h1 className="font-display text-5xl tracking-tight text-ink-950 sm:text-6xl">Ask your documents</h1>
      <p className="mx-auto mt-3 max-w-md text-[15px] leading-relaxed text-ink-500">
        Plain-language answers from your own files, each linked to the passage it came from.
      </p>

      <div className="mx-auto mt-8 grid max-w-xl gap-2 text-left sm:grid-cols-3">
        {[
          { icon: BadgeCheck, title: "Cited", text: "Every statement links to its page." },
          { icon: SearchX, title: "Honest", text: "Says so when the answer isn't there." },
          { icon: Lock, title: "Private", text: "Only you can see your files." },
        ].map((p) => (
          <div key={p.title} className="rounded-xl bg-white/70 px-3.5 py-3 ring-1 ring-ink-200/70">
            <p.icon className="size-4 text-iris-600" aria-hidden />
            <p className="mt-2 text-[13px] font-semibold text-ink-900">{p.title}</p>
            <p className="text-xs leading-relaxed text-ink-500">{p.text}</p>
          </div>
        ))}
      </div>

      {loaded && !ready && (
        <Link
          href="/documents"
          className="mt-8 inline-flex h-11 items-center gap-2 rounded-xl bg-iris-600 px-5 text-[15px] font-medium text-white shadow-[0_1px_2px_rgb(42_31_115/0.3)] transition hover:bg-iris-700"
        >
          <Upload className="size-4" aria-hidden /> Upload a document to get started
        </Link>
      )}

      {suggestions.length > 0 && (
        <div className="mx-auto mt-10 max-w-xl">
          <p className="mb-3 inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.08em] text-ink-400 uppercase">
            <Sparkles className="size-3.5" aria-hidden /> Try asking
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                disabled={!canAsk}
                onClick={() => onAsk(s)}
                className="rounded-xl bg-white px-4 py-3 text-left text-sm text-ink-700 shadow-soft ring-1 ring-ink-200/70 transition hover:-translate-y-0.5 hover:text-ink-950 hover:ring-iris-300 disabled:opacity-50"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
