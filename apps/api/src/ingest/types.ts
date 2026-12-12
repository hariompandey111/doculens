/** A piece of a parsed document, in reading order. */
export type Block =
  | { kind: "heading"; text: string; page: number | null; level: number }
  | { kind: "text"; text: string; page: number | null }
  | { kind: "table"; rows: string[][]; page: number | null };

export interface ParsedDocument {
  /** Null for formats without pages (DOCX, text). */
  pageCount: number | null;
  blocks: Block[];
  /** Shown to the user on the document, e.g. pages with no text layer. */
  warnings: string[];
}

export interface Chunk {
  ordinal: number;
  pageStart: number | null;
  pageEnd: number | null;
  section: string | null;
  kind: "text" | "table";
  /** Shown to the model and the user. */
  content: string;
  /** Embedded and keyword-indexed: content plus the document title and section. */
  searchText: string;
}
