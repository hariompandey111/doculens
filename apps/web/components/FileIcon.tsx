/** A small tile showing the file type, coloured by kind. */
export function FileIcon({ name, mimeType, size = "md" }: { name?: string; mimeType?: string; size?: "sm" | "md" }) {
  const ext = (name?.split(".").pop() ?? "").toLowerCase();
  const kind =
    mimeType === "application/pdf" || ext === "pdf"
      ? { label: "PDF", tone: "from-rose-500 to-red-600" }
      : ext === "docx" || mimeType?.includes("wordprocessing")
        ? { label: "DOC", tone: "from-sky-500 to-blue-600" }
        : ext === "md" || ext === "markdown" || mimeType === "text/markdown"
          ? { label: "MD", tone: "from-ink-500 to-ink-700" }
          : { label: "TXT", tone: "from-ink-400 to-ink-500" };
  const box = size === "sm" ? "h-8 w-7 text-[8px]" : "h-11 w-9 text-[9px]";
  return (
    <span className={`relative inline-flex shrink-0 items-end justify-center rounded-md bg-gradient-to-br pb-1 font-bold tracking-wide text-white shadow-soft ${kind.tone} ${box}`} aria-hidden>
      <span className="absolute top-0 right-0 size-2.5 rounded-bl-md bg-white/35" />
      {kind.label}
    </span>
  );
}
