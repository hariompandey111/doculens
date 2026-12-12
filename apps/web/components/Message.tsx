"use client";

import type { AnswerVerdict, CitationDTO, MessageDTO } from "@doclens/shared";
import { Markdown } from "./Markdown";
import { pageLabel } from "./SourcePanel";
import { Badge } from "./ui";

const VERDICT: Partial<Record<AnswerVerdict, { tone: "good" | "warn" | "bad" | "neutral"; label: string }>> = {
  verified: { tone: "good", label: "Every statement is linked to a source" },
  partial: { tone: "warn", label: "Incomplete: some statements were left out" },
  not_found: { tone: "neutral", label: "No answer found" },
  error: { tone: "bad", label: "Failed" },
};

export function Message({ message, onCite }: { message: MessageDTO; onCite: (c: CitationDTO) => void }) {
  if (message.role === "user") {
    return (
      <div className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-2xl bg-indigo-600 px-4 py-2 text-sm text-white">{message.content}</div>
    );
  }
  if (message.verdict === "redacted") {
    return (
      <div className="rounded-lg border border-dashed border-stone-300 px-4 py-3 text-sm text-stone-500">
        This answer was removed because a document it used has been deleted.
      </div>
    );
  }
  const verdict = message.verdict ? VERDICT[message.verdict] : undefined;
  const outdated = message.citations.some((c) => c.state === "superseded");
  const cite = (n: number) => {
    const found = message.citations.find((c) => c.n === n);
    if (found) onCite(found);
  };

  return (
    <div className="space-y-2 rounded-lg border border-stone-200 bg-white px-4 py-3">
      {outdated && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Out of date: a source document has a newer version. Ask again for a current answer.
        </p>
      )}
      <Markdown text={message.content} onCite={cite} />
      {message.citations.length > 0 && (
        <ul className="flex flex-wrap gap-2 pt-1">
          {message.citations.map((c) => (
            <li key={c.n}>
              <button
                type="button"
                onClick={() => onCite(c)}
                className="rounded-md border border-stone-200 px-2 py-1 text-left text-xs text-stone-600 hover:border-indigo-300 hover:bg-indigo-50"
              >
                <span className="font-semibold text-indigo-800">{c.n}</span> {c.documentTitle}
                {pageLabel(c) && `, ${pageLabel(c)}`}
                {c.state === "superseded" && " (old version)"}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {verdict && <Badge tone={verdict.tone}>{verdict.label}</Badge>}
        {message.issues.map((issue) => (
          <span key={issue.kind} className="text-xs text-stone-500">
            {issue.detail}
          </span>
        ))}
      </div>
    </div>
  );
}
