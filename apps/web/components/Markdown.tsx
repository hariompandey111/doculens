"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Renders text that came from a model or a document, both untrusted. Raw HTML is not rendered,
 * images are dropped and links are shown as plain text. The only thing that becomes clickable
 * is a citation marker we create ourselves.
 */
export function Markdown({ text, onCite }: { text: string; onCite?: (n: number) => void }) {
  const source = onCite ? text.replace(/\[(\d{1,2})\]/g, "[$1](#cite-$1)") : text;
  return (
    <div className="prose-answer text-sm leading-6">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        disallowedElements={["img"]}
        components={{
          a: ({ href, children }) => {
            const cite = onCite ? /^#cite-(\d+)$/.exec(href ?? "") : null;
            if (!cite) return <span>{children}</span>;
            return (
              <button
                type="button"
                onClick={() => onCite!(Number(cite[1]))}
                aria-label={`Show source ${cite[1]}`}
                className="mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded bg-indigo-100 px-1 align-text-top text-xs font-semibold text-indigo-800 hover:bg-indigo-200"
              >
                {cite[1]}
              </button>
            );
          },
          table: ({ children }) => (
            <div className="table-wrap">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}
