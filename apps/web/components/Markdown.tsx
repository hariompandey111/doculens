"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Renders text that came from a model or a document, both untrusted. Raw HTML is not rendered,
 * images are dropped and links are shown as plain text. The only thing that becomes clickable
 * is a citation marker we create ourselves.
 */
export function Markdown({ text, onCite, className = "" }: { text: string; onCite?: (n: number) => void; className?: string }) {
  const source = onCite ? text.replace(/\[(\d{1,2})\]/g, "[$1](#cite-$1)") : text;
  return (
    <div className={`prose-answer ${className}`}>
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
                className="relative -top-px mx-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-iris-100 px-1 align-middle text-[11px] font-semibold text-iris-700 ring-1 ring-iris-200 transition hover:bg-iris-600 hover:text-white hover:ring-iris-600"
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
