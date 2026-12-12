"use client";

import { ArrowUpRight, ChevronRight, CloudUpload, FileStack, History, MessageCircleQuestion, RefreshCw, Sparkles, Trash2, TriangleAlert, Upload } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import useSWR, { useSWRConfig, type ScopedMutator } from "swr";
import type { DocumentDetailDTO, DocumentDTO, DocumentVersionDTO } from "@doclens/shared";
import { useShell } from "@/components/AppShell";
import { FileIcon } from "@/components/FileIcon";
import { Badge, Button, ConfirmButton, ErrorNote, Tag } from "@/components/ui";
import { api, ApiError, fetcher } from "@/lib/api";

const ACCEPT = ".pdf,.docx,.txt,.md,.markdown";

const indexing = (v: DocumentVersionDTO | null) => v?.status === "queued" || v?.status === "processing";

/** The live version is being indexed again in place (after a change of search model). */
const reindexing = (d: DocumentDTO) => !d.pendingVersion && indexing(d.currentVersion);

/** A failed upload, or a live version whose re-indexing failed (it is searchable no more). */
const failedVersion = (d: DocumentDTO) =>
  d.pendingVersion?.status === "failed" ? d.pendingVersion : !d.pendingVersion && d.currentVersion?.status === "failed" ? d.currentVersion : null;

const busy = (d: DocumentDTO) =>
  reindexing(d) ||
  d.pendingVersion?.status === "queued" ||
  d.pendingVersion?.status === "processing" ||
  d.summaryStatus === "pending" ||
  d.summaryStatus === "running";

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

const ago = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};

async function send(path: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  await api(path, { method: "POST", body: form });
}

/**
 * Drops cached chats and passages after a document changes, so text from a deleted or replaced
 * document is not shown again from the browser's memory.
 */
const forgetDerived = (mutate: ScopedMutator) =>
  // Must revalidate: that also forgets recent requests, which would otherwise hand back old data.
  mutate((key) => typeof key === "string" && /^\/api\/(conversations\/|documents\/passages\/)/.test(key), undefined, {
    revalidate: true,
  });

/** An upload that looks like a newer version of a document the user already has. */
interface Clash {
  file: File;
  documentId: string;
  title: string;
}

export default function DocumentsPage() {
  const { mutate } = useSWRConfig();
  const { data, error } = useSWR<{ documents: DocumentDTO[] }>("/api/documents", fetcher, {
    // Poll while anything is being processed.
    refreshInterval: (latest) => (latest?.documents.some(busy) ? 1500 : 0),
  });
  const [failures, setFailures] = useState<string[]>([]);
  const [clashes, setClashes] = useState<Clash[]>([]);
  const [uploading, setUploading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const docs = data?.documents ?? [];

  async function upload(files: File[]) {
    setFailures([]);
    setUploading(files.length);
    for (const file of files) {
      try {
        await send("/api/documents", file);
      } catch (err) {
        if (err instanceof ApiError && err.code === "possible_new_version") {
          setClashes((c) => [...c, { file, documentId: err.details.documentId!, title: err.details.title! }]);
        } else {
          setFailures((f) => [...f, `${file.name}: ${(err as Error).message}`]);
        }
      }
      setUploading((n) => n - 1);
      await mutate("/api/documents");
    }
  }

  async function resolve(clash: Clash, path: string | null) {
    setClashes((c) => c.filter((x) => x !== clash));
    if (!path) return;
    try {
      await send(path, clash.file);
    } catch (err) {
      setFailures((f) => [...f, `${clash.file.name}: ${(err as Error).message}`]);
    }
    await forgetDerived(mutate);
    await mutate("/api/documents");
  }

  return (
    <div className="paper-grain h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-8 sm:py-10">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-4xl tracking-tight text-ink-950">Documents</h1>
            <p className="mt-1 text-[15px] text-ink-500">
              {docs.length ? `${docs.length} ${docs.length === 1 ? "document" : "documents"} · answers come only from these` : "Everything you ask is answered from the files here."}
            </p>
          </div>
          {docs.length > 0 && (
            <Button variant="primary" onClick={() => input.current?.click()} loading={uploading > 0}>
              {uploading === 0 && <Upload className="size-4" aria-hidden />}
              {uploading > 0 ? `Uploading ${uploading}…` : "Upload"}
            </Button>
          )}
        </header>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void upload([...e.dataTransfer.files]);
          }}
          className={`group relative overflow-hidden rounded-2xl border-2 border-dashed text-center transition ${docs.length ? "px-6 py-6" : "px-6 py-14"} ${dragging ? "border-iris-500 bg-iris-50" : "border-ink-300/80 bg-white/60 hover:border-iris-300 hover:bg-white"}`}
        >
          <span className={`mx-auto grid place-items-center rounded-2xl bg-iris-50 text-iris-600 ring-1 ring-iris-100 transition group-hover:scale-105 ${docs.length ? "size-10" : "size-14"}`}>
            <CloudUpload className={docs.length ? "size-5" : "size-7"} aria-hidden />
          </span>
          <p className="mt-3 text-[15px] font-medium text-ink-900">{dragging ? "Drop to upload" : "Drag files here"}</p>
          <p className="mt-0.5 text-sm text-ink-500">
            or{" "}
            <button type="button" className="font-medium text-iris-700 underline-offset-4 hover:underline" onClick={() => input.current?.click()} disabled={uploading > 0}>
              {uploading > 0 ? `Uploading ${uploading}…` : "Choose files"}
            </button>
          </p>
          <p className="mt-3 text-xs text-ink-400">PDF, Word (.docx), Markdown or text · up to 30 MB · scanned PDFs are not supported</p>
          <input
            ref={input}
            type="file"
            multiple
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              void upload([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
        </div>

        {clashes.map((clash) => (
          <div key={clash.file.name} role="alertdialog" className="animate-rise rounded-2xl bg-amber-50 p-5 ring-1 ring-amber-200">
            <div className="flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700">
                <History className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] text-ink-900">
                  <strong className="font-semibold">{clash.file.name}</strong> looks like a newer version of <strong className="font-semibold">{clash.title}</strong>.
                </p>
                <p className="mt-0.5 text-sm text-ink-700">If you keep both, answers can come from either one.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="primary" onClick={() => resolve(clash, `/api/documents/${clash.documentId}/versions`)}>
                    Replace it with this version
                  </Button>
                  <Button onClick={() => resolve(clash, "/api/documents?keepBoth=true")}>Keep both</Button>
                  <Button variant="ghost" onClick={() => resolve(clash, null)}>
                    Don&apos;t upload
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ))}
        {failures.map((f) => (
          <ErrorNote key={f}>{f}</ErrorNote>
        ))}
        <ErrorNote>{error ? (error as Error).message : ""}</ErrorNote>

        {data && !docs.length && (
          <div className="flex flex-col items-center py-6 text-center text-sm text-ink-500">
            <FileStack className="size-6 text-ink-300" aria-hidden />
            <p className="mt-2">No documents yet. Contracts, policies, manuals and reports all work.</p>
          </div>
        )}
        <ul className="space-y-3">
          {docs.map((d) => (
            <DocumentCard key={d.id} doc={d} />
          ))}
        </ul>
      </div>
    </div>
  );
}

function Status({ doc, hasKey }: { doc: DocumentDTO; hasKey: boolean }) {
  const pending = doc.pendingVersion;
  const current = doc.currentVersion;
  if (pending?.status === "failed") return <Badge tone="bad" dot>{current ? "New version failed" : "Failed"}</Badge>;
  if (failedVersion(doc)) return <Badge tone="bad" dot>Re-indexing failed</Badge>;
  if (!hasKey && (pending || reindexing(doc))) return <Badge tone="warn" dot>Waiting for API key</Badge>;
  if (reindexing(doc)) return <Badge tone="iris" dot pulse>Re-indexing</Badge>;
  if (pending) {
    const label = pending.status === "queued" ? "Queued" : "Processing";
    return (
      <Badge tone="iris" dot pulse>
        {current ? `${label} version ${pending.versionNo}` : label}
      </Badge>
    );
  }
  return (
    <Badge tone="good" dot>
      Ready · version {current?.versionNo}
    </Badge>
  );
}

function DocumentCard({ doc }: { doc: DocumentDTO }) {
  const { mutate } = useSWRConfig();
  const { user } = useShell();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const detail = useSWR<{ document: DocumentDetailDTO }>(open ? [`/api/documents/${doc.id}`, doc.updatedAt] : null, ([path]: [string]) =>
    fetcher<{ document: DocumentDetailDTO }>(path),
  );
  const current = doc.currentVersion;
  const pending = doc.pendingVersion;
  const shown = current ?? pending;
  const failed = failedVersion(doc);
  const processing = (pending && pending.status !== "failed") || reindexing(doc);
  const waiting = (pending && pending.status !== "failed") || reindexing(doc) ? (pending ?? current) : null;

  async function act(fn: () => Promise<unknown>) {
    setError("");
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    }
    await forgetDerived(mutate);
    await mutate("/api/documents");
  }

  return (
    <li className="group/card relative animate-rise overflow-hidden rounded-2xl bg-white shadow-soft ring-1 ring-ink-200/70 transition hover:ring-ink-300">
      {processing && <div className="shimmer-bar absolute inset-x-0 top-0 h-0.5" />}
      <div className="flex items-start gap-4 p-4 sm:p-5">
        <FileIcon name={shown?.filename} mimeType={shown?.mimeType} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <button
              type="button"
              onClick={() => setOpen(!open)}
              aria-expanded={open}
              className="flex min-w-0 items-center gap-1.5 text-left text-[15px] font-semibold text-ink-950 hover:text-iris-700"
            >
              <ChevronRight className={`size-4 shrink-0 text-ink-400 transition ${open ? "rotate-90" : ""}`} aria-hidden />
              <span className="truncate">{doc.title}</span>
            </button>
            <Status doc={doc} hasKey={user.hasApiKey} />
          </div>
          <p className="mt-1 truncate pl-5.5 text-[13px] text-ink-500">
            {shown && `${shown.filename} · ${size(shown.sizeBytes)}${shown.pageCount ? ` · ${shown.pageCount} pages` : ""} · ${ago(doc.updatedAt)}`}
          </p>
          {pending && pending.status !== "failed" && current && (
            <p className="mt-1 pl-5.5 text-xs text-ink-500">Answers use version {current.versionNo} until the new one is ready.</p>
          )}
          {reindexing(doc) && user.hasApiKey && (
            <p className="mt-1 pl-5.5 text-xs text-ink-500">Being indexed again for improved search. Answers can use it when this finishes.</p>
          )}
          {waiting && !user.hasApiKey && (
            <p className="mt-1 pl-5.5 text-xs text-amber-800">
              Documents are indexed with your OpenRouter key.{" "}
              <Link href="/settings" className="font-medium underline underline-offset-2 hover:text-amber-950">
                Add it in Settings
              </Link>{" "}
              to make this one searchable.
            </p>
          )}
          {waiting?.error && user.hasApiKey && <p className="mt-1 pl-5.5 text-xs text-ink-500">{waiting.error}</p>}
        </div>
      </div>

      {(failed || doc.flags.length > 0 || (current?.warnings.length ?? 0) > 0) && (
        <div className="space-y-2 px-4 pb-4 sm:px-5">
          {failed && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 ring-1 ring-red-200/70">
              <span className="min-w-0 flex-1">
                {failed.filename}: {failed.error}
                {failed === pending && current && ` Answers still use version ${current.versionNo}.`}
                {failed === current && " Answers cannot use this document until it is indexed again."}
              </span>
              <Button size="sm" onClick={() => act(() => api(`/api/documents/${doc.id}/versions/${failed.id}/retry`, { method: "POST" }))}>
                <RefreshCw className="size-3.5" aria-hidden /> Retry
              </Button>
            </div>
          )}
          {[...doc.flags, ...(current?.warnings ?? [])].map((w) => (
            <p key={w} className="flex items-start gap-2 rounded-xl bg-amber-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-amber-900 ring-1 ring-amber-200/70">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {w}
            </p>
          ))}
        </div>
      )}

      {open && (
        <div className="animate-fade space-y-4 border-t border-ink-100 bg-ink-50/50 px-4 py-4 sm:px-5">
          {doc.summary ? (
            <div>
              <p className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.08em] text-iris-600 uppercase">
                <Sparkles className="size-3.5" aria-hidden /> What&apos;s inside
              </p>
              <p className="text-[15px] leading-relaxed text-ink-900">{doc.summary}</p>
              {doc.topics.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {doc.topics.map((t) => (
                    <Tag key={t}>{t}</Tag>
                  ))}
                </div>
              )}
              {doc.suggestedQuestions.length > 0 && current && (
                <ul className="mt-4 space-y-1">
                  {doc.suggestedQuestions.map((q) => (
                    <li key={q}>
                      <Link
                        href={`/?q=${encodeURIComponent(q)}`}
                        className="inline-flex items-center gap-2 rounded-lg px-2 py-1 text-sm text-ink-700 transition hover:bg-white hover:text-iris-700"
                      >
                        <MessageCircleQuestion className="size-3.5 text-iris-500" aria-hidden />
                        {q}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-ink-400">Summary written by AI from this document. Check the document before relying on it.</p>
            </div>
          ) : doc.summaryStatus === "pending" || doc.summaryStatus === "running" ? (
            <div className="space-y-2">
              {[95, 88, 60].map((w, i) => (
                <div key={i} className="shimmer-bar h-3 rounded-full opacity-50" style={{ width: `${w}%` }} />
              ))}
              <p className="text-xs text-ink-500">Writing a summary…</p>
            </div>
          ) : current ? (
            <p className="text-sm text-ink-500">
              No summary yet.{" "}
              <button type="button" className="font-medium text-iris-700 hover:underline" onClick={() => act(() => api(`/api/documents/${doc.id}/summary`, { method: "POST" }))}>
                Write one
              </button>{" "}
              (needs your API key).
            </p>
          ) : null}
          <Versions versions={detail.data?.document.versions ?? []} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 border-t border-ink-100 px-3 py-2">
        {current && (
          <a
            href={`/api/documents/${doc.id}/file`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-ink-700 transition hover:bg-ink-100 hover:text-ink-950"
          >
            <ArrowUpRight className="size-3.5" aria-hidden />
            Open
          </a>
        )}
        <Button size="sm" variant="ghost" onClick={() => input.current?.click()}>
          <Upload className="size-3.5" aria-hidden />
          Upload new version
        </Button>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void act(() => send(`/api/documents/${doc.id}/versions`, file));
          }}
        />
        <span className="ml-auto" />
        <ConfirmButton
          label="Delete"
          confirmLabel="Delete for good?"
          icon={<Trash2 className="size-3.5" aria-hidden />}
          onConfirm={() => void act(() => api(`/api/documents/${doc.id}`, { method: "DELETE" }))}
        />
      </div>
      {error && (
        <div className="px-4 pb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
    </li>
  );
}

function Versions({ versions }: { versions: DocumentVersionDTO[] }) {
  if (versions.length < 2) return null;
  return (
    <div>
      <p className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.08em] text-ink-400 uppercase">
        <History className="size-3.5" aria-hidden /> Versions
      </p>
      <ol className="relative space-y-2 border-l border-ink-200 pl-4">
        {versions.map((v) => (
          <li key={v.id} className="relative text-[13px] text-ink-700">
            <span className={`absolute top-1.5 -left-[21px] size-2 rounded-full ring-2 ring-white ${v.status === "ready" ? "bg-emerald-500" : v.status === "failed" ? "bg-red-500" : "bg-ink-300"}`} />
            <span className="font-medium text-ink-900">Version {v.versionNo}</span> · {v.filename} ·{" "}
            {v.status === "superseded" ? "replaced (file and contents removed)" : v.status} · {ago(v.createdAt)}
          </li>
        ))}
      </ol>
    </div>
  );
}
