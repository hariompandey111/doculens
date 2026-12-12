import type { Block, Chunk } from "./types.js";

/**
 * Splits blocks into retrieval chunks.
 *
 * Rules, each there for a reason:
 *  - A chunk never spans two pages, so every citation can name an exact page.
 *  - A table is kept whole when it fits. A large table is split by rows, and every part repeats
 *    the header row: a row of numbers without its column names cannot be answered from.
 *  - A table continued on the next page gets the previous page's header row.
 *  - Prose chunks overlap by one sentence, so a fact split across a boundary survives.
 *  - Each chunk records the nearest heading above it (its section); the search text adds the
 *    document title and section, so "the termination clause" finds the clause by its heading.
 */

const TARGET_CHARS = 1200;
const MAX_CHARS = 2000;
const MAX_TABLE_CHARS = 2400;

export function renderTable(rows: string[][]): string {
  const width = Math.max(...rows.map((r) => r.length));
  return rows
    .map((r) => {
      const cells = Array.from({ length: width }, (_, i) => (r[i] ?? "").replace(/\|/g, "/"));
      return `| ${cells.join(" | ")} |`;
    })
    .join("\n");
}

export function splitSentences(text: string): string[] {
  const parts = text.match(/[^.!?\n]+(?:[.!?]+["')\]]*|\n|$)\s*/g) ?? [text];
  return parts.map((s) => s.trim()).filter(Boolean);
}

/** Header row: the first row, if it looks like labels rather than data. */
function headerOf(rows: string[][]): string[] | null {
  const first = rows[0];
  if (!first || rows.length < 2) return null;
  const numeric = first.filter((c) => /^[\s$€£₹%.,()\d-]+$/.test(c) && /\d/.test(c)).length;
  return numeric <= first.length / 3 ? first : null;
}

export function chunkBlocks(blocks: Block[], title: string): Chunk[] {
  const chunks: Chunk[] = [];
  let section: string | null = null;
  let buf: string[] = [];
  let bufPage: number | null = null;
  let carry: string | null = null; // one-sentence overlap into the next prose chunk
  let lastTable: { header: string[] | null; cols: number; page: number | null } | null = null;

  const push = (kind: Chunk["kind"], content: string, page: number | null) => {
    const header = section ? `${title} — ${section}` : title;
    chunks.push({
      ordinal: chunks.length,
      pageStart: page,
      pageEnd: page,
      section,
      kind,
      content,
      searchText: `${header}\n${content}`,
    });
  };

  const flush = (keepOverlap: boolean) => {
    // A heading with nothing under it is not worth a passage of its own: every passage of the
    // section already carries the heading in its search text.
    const headingOnly = buf.length === 1 && buf[0] === section;
    const content = headingOnly ? "" : buf.join("\n\n").trim();
    if (content) {
      push("text", content, bufPage);
      if (keepOverlap) {
        const sentences = splitSentences(buf[buf.length - 1] ?? "");
        const last = sentences[sentences.length - 1];
        carry = last && last.length < 300 ? last : null;
      } else {
        carry = null;
      }
    }
    buf = [];
  };

  const addText = (text: string, page: number | null) => {
    if (page !== bufPage) {
      // A heading at the bottom of a page belongs with the text that follows it.
      const onlyHeading = buf.length === 1 && buf[0] === section;
      if (!onlyHeading) flush(false);
      carry = null;
      bufPage = page;
    }
    if (!buf.length && carry) buf.push(carry);
    carry = null;

    const pieces = text.length > MAX_CHARS ? packSentences(splitSentences(text), TARGET_CHARS) : [text];
    for (const piece of pieces) {
      const size = buf.reduce((n, s) => n + s.length, 0);
      if (size > 0 && size + piece.length > TARGET_CHARS) {
        flush(true);
        if (carry) buf.push(carry);
        carry = null;
      }
      buf.push(piece);
    }
  };

  blocks.forEach((block, index) => {
    if (block.kind === "heading") {
      flush(false);
      section = block.text.slice(0, 200);
      bufPage = block.page;
      buf.push(block.text);
      return;
    }

    if (block.kind === "text") {
      addText(block.text, block.page);
      return;
    }

    // Table. A short paragraph right before it is usually its caption: take it along.
    let caption: string | null = null;
    const prevBlock = blocks[index - 1];
    const lastBuf = buf[buf.length - 1];
    if (prevBlock?.kind === "text" && prevBlock.page === block.page && lastBuf === prevBlock.text && prevBlock.text.length < 200) {
      caption = buf.pop() ?? null;
    }
    flush(false);
    bufPage = block.page;

    let rows = block.rows;
    const cols = Math.max(...rows.map((r) => r.length));
    let header = headerOf(rows);
    const startsPage = !blocks.slice(0, index).some((b) => b.page === block.page);
    if (!header && lastTable?.header && lastTable.cols === cols && startsPage && lastTable.page !== block.page) {
      header = lastTable.header;
      rows = [header, ...rows];
      caption = caption ?? "(table continued from the previous page)";
    }

    const prefix = caption ? `${caption}\n` : "";
    const whole = renderTable(rows);
    if (prefix.length + whole.length <= MAX_TABLE_CHARS) {
      push("table", prefix + whole, block.page);
    } else {
      const body = header ? rows.slice(1) : rows;
      let part: string[][] = [];
      let size = 0;
      const emit = () => {
        if (!part.length) return;
        push("table", prefix + renderTable(header ? [header, ...part] : part), block.page);
        part = [];
        size = 0;
      };
      for (const row of body) {
        const rowSize = row.join(" | ").length + 4;
        if (size + rowSize > TARGET_CHARS && part.length) emit();
        part.push(row);
        size += rowSize;
      }
      emit();
    }
    lastTable = { header, cols, page: block.page };
  });
  flush(false);
  return chunks.filter((c) => c.content.replace(/\W/g, "").length >= 3);
}

function packSentences(sentences: string[], target: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if (cur && cur.length + s.length + 1 > target) {
      out.push(cur);
      cur = s;
    } else {
      cur = cur ? `${cur} ${s}` : s;
    }
  }
  if (cur) out.push(cur);
  // A single "sentence" longer than the limit (e.g. a long list without full stops) is cut hard.
  return out.flatMap((p) => (p.length <= MAX_CHARS ? [p] : p.match(new RegExp(`[\\s\\S]{1,${MAX_CHARS}}`, "g")) ?? [p]));
}
