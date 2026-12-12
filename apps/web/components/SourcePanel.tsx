"use client";

import { ArrowUpRight, Clock, FileX2, Layers, X } from "lucide-react";
import useSWR from "swr";
import type { CitationDTO, SourcePassageDTO } from "@doclens/shared";
import { fetcher } from "@/lib/api";
import { FileIcon } from "./FileIcon";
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

function Meta({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex items-center gap-1 rounded-md bg-ink-100 px-2 py-0.5 text-xs text-ink-700">{children}</span>;
}

export function SourcePanel({ citation, onClose }: { citation: CitationDTO; onClose: () => void }) {
  const live = citation.state === "live" && citation.chunkId;
  const { data, error } = useSWR<{ passage: SourcePassageDTO }>(live ? `/api/documents/passages/${citation.chunkId}` : null, fetcher, {
    shouldRetryOnError: false,
  });
  const passage = data?.passage;
  const isPdf = passage?.mimeType === "application/pdf";

  return (
    <>
      <div className="fixed inset-0 z-20 animate-fade bg-ink-950/20 lg:hidden" onClick={onClose} />
      <aside
        aria-label={`Source ${citation.n}`}
        className="fixed inset-y-0 right-0 z-30 flex w-full max-w-[440px] animate-slide-in flex-col border-l border-ink-200/70 bg-paper shadow-lift lg:static lg:z-auto lg:shadow-none"
      >
        <header className="flex items-start gap-3 px-5 pt-5 pb-4">
          <FileIcon mimeType={passage?.mimeType} name={citation.documentTitle} />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold tracking-[0.08em] text-iris-600 uppercase">Source {citation.n}</p>
            <h2 className="mt-0.5 truncate font-display text-xl leading-tight text-ink-950">{citation.documentTitle}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close source" className="rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-100 hover:text-ink-900">
            <X className="size-4" />
          </button>
        </header>
        <div className="flex flex-wrap gap-1.5 border-b border-ink-200/70 px-5 pb-4">
          {pageLabel(citation) && <Meta>{pageLabel(citation)}</Meta>}
          <Meta>
            <Layers className="size-3" aria-hidden /> version {citation.versionNo}
          </Meta>
          {passage?.section && <Meta>§ {passage.section}</Meta>}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {!live || error ? (
            <div className="flex flex-col items-center px-4 py-12 text-center">
              <span className="grid size-11 place-items-center rounded-2xl bg-ink-100 text-ink-500">
                {citation.state === "deleted" ? <FileX2 className="size-5" /> : <Clock className="size-5" />}
              </span>
              <p className="mt-4 max-w-xs text-sm text-ink-700">
                {citation.state === "deleted"
                  ? "This document has been deleted, so the passage is gone."
                  : "This passage came from a version that has since been replaced. Ask again to get an answer from the current version."}
              </p>
            </div>
          ) : passage ? (
            <figure className="relative animate-fade rounded-2xl bg-white p-5 shadow-soft ring-1 ring-ink-200/70">
              <span className="absolute top-5 bottom-5 left-0 w-[3px] rounded-r-full bg-iris-300" aria-hidden />
              <Markdown text={withTableRule(passage.content)} className="text-[14px]" />
              <figcaption className="mt-4 text-xs text-ink-400">Exactly as extracted from the file. Compare with the original for anything that matters.</figcaption>
            </figure>
          ) : (
            <div className="space-y-2.5">
              {[92, 100, 85, 96, 60].map((w, i) => (
                <div key={i} className="shimmer-bar h-3 rounded-full opacity-50" style={{ width: `${w}%` }} />
              ))}
            </div>
          )}
        </div>

        {passage && (
          <div className="border-t border-ink-200/70 p-4">
            <a
              href={`/api/documents/${passage.documentId}/file${isPdf && passage.pageStart ? `#page=${passage.pageStart}` : ""}`}
              target="_blank"
              rel="noreferrer"
              className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-ink-950 text-sm font-medium text-white transition hover:bg-ink-700"
            >
              Open the document{isPdf && passage.pageStart ? ` at page ${passage.pageStart}` : ""}
              <ArrowUpRight className="size-4" aria-hidden />
            </a>
          </div>
        )}
      </aside>
    </>
  );
}
