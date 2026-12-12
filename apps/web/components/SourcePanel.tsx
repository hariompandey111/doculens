"use client";

import useSWR from "swr";
import type { CitationDTO, SourcePassageDTO } from "@doclens/shared";
import { fetcher } from "@/lib/api";
import { Markdown } from "./Markdown";

/** Pipe tables need a separator row to render; passages store header and rows only. */
export function withTableRule(content: string): string {
  const lines = content.split("\n");
  const first = lines.findIndex((l) => l.startsWith("|"));
  if (first < 0) return content.replace(/\n/g, "  \n");
  const columns = lines[first]!.split("|").length - 2;
  const before = lines.slice(0, first);
  return [...before, "", lines[first]!, `|${" --- |".repeat(columns)}`, ...lines.slice(first + 1)].join("\n");
}

export function pageLabel(c: { pageStart: number | null; pageEnd: number | null }): string {
  if (c.pageStart === null) return "";
  return c.pageEnd && c.pageEnd !== c.pageStart ? `pages ${c.pageStart}–${c.pageEnd}` : `page ${c.pageStart}`;
}

export function SourcePanel({ citation, onClose }: { citation: CitationDTO; onClose: () => void }) {
  const live = citation.state === "live" && citation.chunkId;
  const { data, error } = useSWR<{ passage: SourcePassageDTO }>(live ? `/api/documents/passages/${citation.chunkId}` : null, fetcher, {
    shouldRetryOnError: false,
  });
  const passage = data?.passage;

  return (
    <aside className="fixed inset-y-0 right-0 z-10 flex w-full max-w-md flex-col border-l border-stone-200 bg-white shadow-xl lg:static lg:shadow-none">
      <div className="flex items-start gap-3 border-b border-stone-200 p-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Source {citation.n}</p>
          <p className="truncate font-medium">{citation.documentTitle}</p>
          <p className="text-xs text-stone-500">
            {[pageLabel(citation), `version ${citation.versionNo}`, passage?.section].filter(Boolean).join(" · ")}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close source" className="rounded px-2 text-lg text-stone-500 hover:bg-stone-100">
          ×
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {!live || error ? (
          <p className="text-sm text-stone-600">
            {citation.state === "deleted"
              ? "This document has been deleted, so the passage is gone."
              : "This passage came from a version that has since been replaced. Ask again to get an answer from the current version."}
          </p>
        ) : passage ? (
          <Markdown text={withTableRule(passage.content)} />
        ) : (
          <p className="text-sm text-stone-500">Loading…</p>
        )}
      </div>
      {passage && (
        <a
          href={`/api/documents/${passage.documentId}/file${passage.mimeType === "application/pdf" && passage.pageStart ? `#page=${passage.pageStart}` : ""}`}
          target="_blank"
          rel="noreferrer"
          className="border-t border-stone-200 p-4 text-sm font-medium text-indigo-700 underline"
        >
          Open the document{passage.mimeType === "application/pdf" && passage.pageStart ? ` at page ${passage.pageStart}` : ""}
        </a>
      )}
    </aside>
  );
}
