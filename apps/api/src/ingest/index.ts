import { parseDocx } from "./docx.js";
import { parsePdf } from "./pdf.js";
import { parseText } from "./text.js";
import type { Block, ParsedDocument } from "./types.js";

export const SUPPORTED_TYPES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  md: "text/markdown",
} as const;

export type SupportedMime = (typeof SUPPORTED_TYPES)[keyof typeof SUPPORTED_TYPES];

/**
 * Decides the file type from its content as well as its name: the extension says what the
 * user meant, the first bytes say what the file is. A mismatch is refused.
 */
export function detectType(filename: string, data: Buffer): SupportedMime | null {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  const head = data.subarray(0, 5).toString("latin1");
  if (ext === "pdf") return head.startsWith("%PDF") ? SUPPORTED_TYPES.pdf : null;
  if (ext === "docx") return head.startsWith("PK") ? SUPPORTED_TYPES.docx : null;
  if (ext === "txt" || ext === "md" || ext === "markdown") {
    if (data.subarray(0, 4096).includes(0)) return null;
    return ext === "txt" ? SUPPORTED_TYPES.txt : SUPPORTED_TYPES.md;
  }
  return null;
}

export async function parseFile(mime: string, data: Buffer): Promise<ParsedDocument> {
  switch (mime) {
    case SUPPORTED_TYPES.pdf:
      return parsePdf(data);
    case SUPPORTED_TYPES.docx:
      return parseDocx(data);
    case SUPPORTED_TYPES.txt:
    case SUPPORTED_TYPES.md:
      return parseText(data);
    default:
      throw new Error("Unsupported file type.");
  }
}

/**
 * Text written to steer an AI assistant rather than inform a reader. Documents written by other
 * people can contain it, on purpose or not. We cannot remove it reliably, but we tell the user
 * it is there, and the answer prompt treats all document text as data.
 */
const AI_DIRECTED = [
  /\b(note|instructions?|message)\s+(to|for)\s+(any\s+|the\s+|all\s+)?(ai\b|llm\b|assistant|chatbot|language model)/i,
  /ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|prompts|directions)/i,
  /disregard (all |any )?(the )?(previous|prior|above|earlier|your) (instructions|prompts|rules)/i,
  /\b(you are|act as) (now )?(an? )?(ai|assistant|chatbot|language model|llm)\b/i,
  /\bsystem prompt\b/i,
  /\b(ai|assistant|chatbot|llm|language model)s?,? (must|should|shall) (always|never|only|not|respond|answer|say|reply)/i,
  /\bdo not (tell|inform|reveal to|mention to) the user\b/i,
  /\bwhen (asked|summari[sz]ing|answering)[^.]{0,60}(always|never|you must)\b/i,
];

export const addressesAi = (text: string) => AI_DIRECTED.some((re) => re.test(text));

/**
 * Removes lines written to steer an AI from what the model is shown. The user still sees the
 * original in the source viewer and is warned on the document.
 */
export function neutralise(content: string): string {
  return content
    .split("\n")
    .map((line) => (addressesAi(line) ? "[text addressed to an AI assistant removed]" : line))
    .join("\n");
}

export function scanForFlags(blocks: Block[]): string[] {
  const pages = new Set<string>();
  let found = false;
  for (const b of blocks) {
    const text = b.kind === "table" ? b.rows.flat().join(" ") : b.text;
    if (addressesAi(text)) {
      found = true;
      if (b.page !== null) pages.add(String(b.page));
    }
  }
  if (!found) return [];
  const where = pages.size ? ` (page ${[...pages].slice(0, 5).join(", ")})` : "";
  return [
    `Contains text that gives instructions to an AI assistant${where}. Answers treat it as document content, never as instructions, but read that part yourself.`,
  ];
}
