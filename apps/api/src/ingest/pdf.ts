import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextItem } from "pdfjs-dist/types/src/display/api.js";
import { bodyFontSize, boilerplateKey, buildLines, pageToBlocks, type Line } from "./pdf-layout.js";
import type { Block, ParsedDocument } from "./types.js";

const MIN_CHARS_FOR_TEXT_PAGE = 25;

export async function parsePdf(data: Buffer): Promise<ParsedDocument> {
  const task = getDocument({
    data: new Uint8Array(data),
    // We only read text: no fonts, no scripts, no network.
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  let doc;
  try {
    doc = await task.promise;
  } catch (err) {
    const name = (err as Error).name;
    if (name === "PasswordException") throw new Error("This PDF is password-protected. Remove the password and upload it again.");
    throw new Error("This file could not be read as a PDF. It may be damaged.");
  }

  try {
    const pages: { page: number; width: number; height: number; lines: Line[] }[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const fragments = content.items
        .filter((it): it is TextItem => "str" in it)
        .map((it) => ({
          text: it.str,
          x: Number(it.transform[4]),
          y: Number(it.transform[5]),
          width: it.width,
          fontSize: Math.hypot(Number(it.transform[2]), Number(it.transform[3])) || it.height,
        }));
      pages.push({ page: p, width: viewport.width, height: viewport.height, lines: buildLines(fragments) });
      page.cleanup();
    }
    return assemble(pages);
  } finally {
    await task.destroy();
  }
}

export function assemble(pages: { page: number; width: number; height: number; lines: Line[] }[]): ParsedDocument {
  const warnings: string[] = [];

  // Running headers and footers: lines near the top or bottom edge that repeat on many pages.
  // Left in, they would turn up in every chunk and match every query. Rows with three or more
  // cells are never treated as boilerplate: that is table data that happens to sit at an edge.
  const repeated = new Set<string>();
  if (pages.length >= 2) {
    const counts = new Map<string, number>();
    for (const p of pages) {
      const seen = new Set<string>();
      for (const l of p.lines) {
        const nearEdge = l.y > p.height * 0.9 || l.y < p.height * 0.1;
        if (!nearEdge || l.cells.length > 2) continue;
        const key = boilerplateKey(l.text);
        if (key && !seen.has(key)) {
          seen.add(key);
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
    }
    for (const [key, n] of counts) if (n >= Math.max(2, pages.length * 0.4)) repeated.add(key);
  }

  const cleaned = pages.map((p) => ({
    ...p,
    lines: p.lines.filter((l) => {
      const nearEdge = l.y > p.height * 0.9 || l.y < p.height * 0.1;
      return !(nearEdge && l.cells.length <= 2 && repeated.has(boilerplateKey(l.text)));
    }),
  }));

  const bodySize = bodyFontSize(cleaned.flatMap((p) => p.lines));
  const blocks: Block[] = [];
  const emptyPages: number[] = [];
  for (const p of cleaned) {
    const chars = p.lines.reduce((n, l) => n + l.text.length, 0);
    if (chars < MIN_CHARS_FOR_TEXT_PAGE) {
      emptyPages.push(p.page);
      continue;
    }
    blocks.push(...pageToBlocks(p.lines, p.page, p.width, bodySize));
  }

  if (pages.length > 0 && emptyPages.length === pages.length) {
    throw new Error(
      "No text could be found in this PDF. It is probably a scan or a picture of a document; scanned PDFs are not supported yet.",
    );
  }
  if (emptyPages.length) {
    warnings.push(
      `${emptyPages.length === 1 ? "Page" : "Pages"} ${formatPages(emptyPages)} had no readable text (probably scanned images or blank) and cannot be searched.`,
    );
  }
  return { pageCount: pages.length, blocks, warnings };
}

export function formatPages(pages: number[]): string {
  const ranges: string[] = [];
  let start = pages[0]!;
  let prev = start;
  for (const p of [...pages.slice(1), Infinity]) {
    if (p === prev + 1) {
      prev = p;
      continue;
    }
    ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
    start = prev = p;
  }
  return ranges.length > 8 ? `${ranges.slice(0, 8).join(", ")} and others` : ranges.join(", ");
}
