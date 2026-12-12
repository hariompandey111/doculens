"use client";

import { AlertTriangle, BadgeCheck, Clock, Info, SearchX, Trash2, XCircle } from "lucide-react";
import type { CitationDTO, MessageDTO } from "@doclens/shared";
import { LogoMark } from "./Logo";
import { Markdown } from "./Markdown";
import { pageLabel } from "./SourcePanel";
import { Badge } from "./ui";

export function UserBubble({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex animate-rise justify-end">
      <div className="max-w-[80%] rounded-2xl rounded-br-md bg-ink-950 px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap text-white shadow-soft">
        {children}
      </div>
    </div>
  );
}

export function AssistantFrame({ children, tone = "default" }: { children: React.ReactNode; tone?: "default" | "muted" | "error" }) {
  const ring = tone === "error" ? "ring-red-200/80 bg-red-50/40" : tone === "muted" ? "ring-ink-200/70 bg-white/70" : "ring-ink-200/70 bg-white";
  return (
    <div className="flex animate-rise gap-3">
      <LogoMark className="mt-1 size-7 shrink-0" />
      <div className={`min-w-0 flex-1 rounded-2xl rounded-tl-md px-5 py-4 shadow-soft ring-1 ${ring}`}>{children}</div>
    </div>
  );
}

export function Message({ message, onCite }: { message: MessageDTO; onCite: (c: CitationDTO) => void }) {
  if (message.role === "user") return <UserBubble>{message.content}</UserBubble>;

  if (message.verdict === "redacted") {
    return (
      <div className="flex animate-rise items-center gap-3 rounded-2xl border border-dashed border-ink-300 px-4 py-3 text-sm text-ink-500">
        <Trash2 className="size-4 shrink-0" aria-hidden />
        This answer was removed because a document it used has been deleted.
      </div>
    );
  }

  const outdated = message.citations.some((c) => c.state === "superseded");
  const cite = (n: number) => {
    const found = message.citations.find((c) => c.n === n);
    if (found) onCite(found);
  };

  if (message.verdict === "not_found" || message.verdict === "error") {
    const failed = message.verdict === "error";
    return (
      <AssistantFrame tone={failed ? "error" : "muted"}>
        <div className="flex items-start gap-3">
          <span className={`grid size-8 shrink-0 place-items-center rounded-xl ${failed ? "bg-red-100 text-red-700" : "bg-ink-100 text-ink-500"}`}>
            {failed ? <XCircle className="size-4" /> : <SearchX className="size-4" />}
          </span>
          <div className="min-w-0 flex-1 space-y-2 pt-1">
            <p className={`text-[15px] leading-relaxed ${failed ? "text-red-900" : "text-ink-700"}`}>{message.content}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={failed ? "bad" : "neutral"}>{failed ? "Failed" : "No answer found"}</Badge>
              <Issues message={message} />
            </div>
          </div>
        </div>
      </AssistantFrame>
    );
  }

  return (
    <AssistantFrame>
      {outdated && (
        <p className="mb-3 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-900 ring-1 ring-amber-200/70">
          <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            <strong className="font-semibold">Out of date:</strong> a source document has a newer version. Ask again for a current answer.
          </span>
        </p>
      )}
      <Markdown text={message.content} onCite={cite} />

      {message.citations.length > 0 && (
        <div className="mt-4 border-t border-ink-100 pt-3">
          <p className="mb-2 text-[11px] font-semibold tracking-[0.08em] text-ink-400 uppercase">Sources</p>
          <ul className="flex flex-wrap gap-2">
            {message.citations.map((c) => (
              <li key={c.n}>
                <button
                  type="button"
                  onClick={() => onCite(c)}
                  className="group inline-flex max-w-[280px] items-center gap-2 rounded-lg bg-ink-50 py-1 pr-2.5 pl-1 text-left text-xs text-ink-700 ring-1 ring-ink-200/80 transition hover:bg-iris-50 hover:ring-iris-200"
                >
                  <span className="grid h-5 min-w-5 place-items-center rounded-md bg-white px-1 text-[11px] font-semibold text-iris-700 ring-1 ring-ink-200 group-hover:ring-iris-200">
                    {c.n}
                  </span>
                  <span className="truncate font-medium text-ink-900">{c.documentTitle}</span>
                  {pageLabel(c) && <span className="shrink-0 text-ink-500">{pageLabel(c)}</span>}
                  {c.state === "superseded" && <span className="shrink-0 text-amber-700">(old version)</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {message.verdict === "verified" && (
          <Badge tone="good" icon={<BadgeCheck className="size-3.5" aria-hidden />}>
            Every statement is linked to a source
          </Badge>
        )}
        {message.verdict === "partial" && (
          <Badge tone="warn" icon={<AlertTriangle className="size-3.5" aria-hidden />}>
            Incomplete: some statements were left out
          </Badge>
        )}
        <Issues message={message} />
      </div>
    </AssistantFrame>
  );
}

function Issues({ message }: { message: MessageDTO }) {
  return (
    <>
      {message.issues.map((issue) => (
        <span key={issue.kind} className="inline-flex items-center gap-1 text-xs text-ink-500">
          <Info className="size-3.5 shrink-0" aria-hidden />
          {issue.detail}
        </span>
      ))}
    </>
  );
}
