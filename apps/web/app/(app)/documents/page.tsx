"use client";

import { useRef, useState } from "react";
import useSWR, { useSWRConfig, type ScopedMutator } from "swr";
import type { DocumentDetailDTO, DocumentDTO, DocumentVersionDTO } from "@doclens/shared";
import { api, ApiError, fetcher } from "@/lib/api";
import { Badge, Button, ConfirmButton, ErrorNote } from "@/components/ui";

const ACCEPT = ".pdf,.docx,.txt,.md,.markdown";

const busy = (d: DocumentDTO) =>
  d.pendingVersion?.status === "queued" ||
  d.pendingVersion?.status === "processing" ||
  d.summaryStatus === "pending" ||
  d.summaryStatus === "running";

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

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
    <div className="h-full overflow-auto">
      <div className="mx-auto max-w-3xl space-y-4 p-4">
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
          className={`rounded-lg border-2 border-dashed p-6 text-center ${dragging ? "border-indigo-500 bg-indigo-50" : "border-stone-300 bg-white"}`}
        >
          <p className="text-sm text-stone-700">Drop files here, or</p>
          <Button variant="primary" className="mt-2" onClick={() => input.current?.click()} disabled={uploading > 0}>
            {uploading > 0 ? `Uploading ${uploading}…` : "Choose files"}
          </Button>
          <p className="mt-2 text-xs text-stone-500">PDF, Word (.docx), Markdown or text, up to 30 MB. Scanned PDFs are not supported.</p>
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
          <div key={clash.file.name} role="alertdialog" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">
            <p>
              <strong>{clash.file.name}</strong> looks like a newer version of <strong>{clash.title}</strong>. If you keep both, answers can
              come from either one.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => resolve(clash, `/api/documents/${clash.documentId}/versions`)}>
                Replace it with this version
              </Button>
              <Button onClick={() => resolve(clash, "/api/documents?keepBoth=true")}>Keep both</Button>
              <Button onClick={() => resolve(clash, null)}>Don&apos;t upload</Button>
            </div>
          </div>
        ))}
        {failures.map((f) => (
          <ErrorNote key={f}>{f}</ErrorNote>
        ))}
        <ErrorNote>{error ? (error as Error).message : ""}</ErrorNote>
        {data && !data.documents.length && <p className="text-center text-sm text-stone-500">No documents yet.</p>}
        <ul className="space-y-3">
          {data?.documents.map((d) => (
            <DocumentCard key={d.id} doc={d} />
          ))}
        </ul>
      </div>
    </div>
  );
}

function Status({ doc }: { doc: DocumentDTO }) {
  const pending = doc.pendingVersion;
  const current = doc.currentVersion;
  if (pending?.status === "failed") return <Badge tone="bad">{current ? "New version failed" : "Failed"}</Badge>;
  if (pending) {
    const label = pending.status === "queued" ? "Queued" : "Processing";
    return <Badge tone="warn">{current ? `${label} version ${pending.versionNo}` : label}</Badge>;
  }
  return <Badge tone="good">Ready · version {current?.versionNo}</Badge>;
}

function DocumentCard({ doc }: { doc: DocumentDTO }) {
  const { mutate } = useSWRConfig();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const detail = useSWR<{ document: DocumentDetailDTO }>(open ? [`/api/documents/${doc.id}`, doc.updatedAt] : null, ([path]: [string]) =>
    fetcher<{ document: DocumentDetailDTO }>(path),
  );
  const current = doc.currentVersion;
  const pending = doc.pendingVersion;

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
    <li className="rounded-lg border border-stone-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="min-w-0 flex-1 truncate text-left font-medium">
          {open ? "▾" : "▸"} {doc.title}
        </button>
        <Status doc={doc} />
      </div>

      {pending?.status === "failed" && (
        <div className="mt-2 space-y-2">
          <ErrorNote>
            {pending.filename}: {pending.error}
            {current && ` Answers still use version ${current.versionNo}.`}
          </ErrorNote>
          <Button onClick={() => act(() => api(`/api/documents/${doc.id}/versions/${pending.id}/retry`, { method: "POST" }))}>Retry</Button>
        </div>
      )}
      {pending && pending.status !== "failed" && current && (
        <p className="mt-2 text-xs text-stone-500">Answers use version {current.versionNo} until the new one is ready.</p>
      )}
      {doc.flags.map((flag) => (
        <p key={flag} className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          ⚠ {flag}
        </p>
      ))}
      {current?.warnings.map((w) => (
        <p key={w} className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {w}
        </p>
      ))}

      {open && (
        <div className="mt-3 space-y-3 border-t border-stone-100 pt-3 text-sm">
          {doc.summary ? (
            <div className="space-y-2">
              <p>{doc.summary}</p>
              <div className="flex flex-wrap gap-1">
                {doc.topics.map((t) => (
                  <Badge key={t}>{t}</Badge>
                ))}
              </div>
              {doc.suggestedQuestions.length > 0 && (
                <ul className="list-disc pl-5 text-stone-600">
                  {doc.suggestedQuestions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-stone-500">Summary written by AI from this document. Check the document before relying on it.</p>
            </div>
          ) : doc.summaryStatus === "pending" || doc.summaryStatus === "running" ? (
            <p className="text-stone-500">Writing a summary…</p>
          ) : current ? (
            <p className="text-stone-500">
              No summary yet.{" "}
              <button
                type="button"
                className="text-indigo-700 underline"
                onClick={() => act(() => api(`/api/documents/${doc.id}/summary`, { method: "POST" }))}
              >
                Write one
              </button>{" "}
              (needs your API key).
            </p>
          ) : null}
          <Versions versions={detail.data?.document.versions ?? []} />
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {current && (
          <a href={`/api/documents/${doc.id}/file`} target="_blank" rel="noreferrer" className="text-sm font-medium text-indigo-700 underline">
            Open
          </a>
        )}
        <span className="flex-1 text-xs text-stone-500">
          {current && `${current.filename} · ${size(current.sizeBytes)}${current.pageCount ? ` · ${current.pageCount} pages` : ""}`}
        </span>
        <Button onClick={() => input.current?.click()}>Upload new version</Button>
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
        <ConfirmButton
          label="Delete"
          confirmLabel="Delete for good?"
          onConfirm={() => void act(() => api(`/api/documents/${doc.id}`, { method: "DELETE" }))}
        />
      </div>
      <div className="mt-2">
        <ErrorNote>{error}</ErrorNote>
      </div>
    </li>
  );
}

function Versions({ versions }: { versions: DocumentVersionDTO[] }) {
  if (versions.length < 2) return null;
  return (
    <div>
      <p className="font-medium">Versions</p>
      <ul className="text-stone-600">
        {versions.map((v) => (
          <li key={v.id}>
            {v.versionNo}. {v.filename} — {v.status === "superseded" ? "replaced (file and contents removed)" : v.status},{" "}
            {new Date(v.createdAt).toLocaleString()}
          </li>
        ))}
      </ul>
    </div>
  );
}
