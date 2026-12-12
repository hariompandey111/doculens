import type { Block } from "./types.js";

/**
 * Turns positioned text fragments from one PDF page into blocks (headings, paragraphs, tables).
 *
 * PDFs have no paragraphs or tables, only glyph runs at coordinates. We rebuild:
 *   lines   fragments at the same baseline
 *   cells   runs within a line separated by a wide horizontal gap
 *   tables  consecutive lines that are split into several short cells
 *   columns a two-column page is read left column first, then right
 * Pure functions over plain data, so they can be tested without a PDF.
 */

export interface Fragment {
  text: string;
  x: number;
  /** Baseline, PDF coordinates (y grows upwards). */
  y: number;
  width: number;
  fontSize: number;
}

export interface PageInput {
  page: number;
  width: number;
  height: number;
  fragments: Fragment[];
}

interface Cell {
  x0: number;
  x1: number;
  text: string;
}

export interface Line {
  y: number;
  fontSize: number;
  cells: Cell[];
  text: string;
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

/** Groups fragments into lines (top to bottom), each line's fragments into cells (left to right). */
export function buildLines(fragments: Fragment[]): Line[] {
  const frags = fragments.filter((f) => f.text.trim().length > 0 && f.fontSize > 0);
  frags.sort((a, b) => b.y - a.y || a.x - b.x);

  const rows: Fragment[][] = [];
  for (const f of frags) {
    const row = rows[rows.length - 1];
    const tolerance = Math.max(1.5, f.fontSize * 0.45);
    if (row && Math.abs(row[0]!.y - f.y) <= tolerance) row.push(f);
    else rows.push([f]);
  }

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const fontSize = median(row.map((f) => f.fontSize));
    const cellGap = Math.max(fontSize * 0.9, 6);
    const cells: Cell[] = [];
    for (const f of row) {
      const cell = cells[cells.length - 1];
      const gap = cell ? f.x - cell.x1 : Infinity;
      if (cell && gap < cellGap) {
        const needsSpace = gap > fontSize * 0.12 && !cell.text.endsWith(" ") && !f.text.startsWith(" ");
        cell.text += (needsSpace ? " " : "") + f.text;
        cell.x1 = Math.max(cell.x1, f.x + f.width);
      } else {
        cells.push({ x0: f.x, x1: f.x + f.width, text: f.text });
      }
    }
    for (const c of cells) c.text = c.text.replace(/\s+/g, " ").trim();
    const kept = cells.filter((c) => c.text.length > 0);
    return { y: row[0]!.y, fontSize, cells: kept, text: kept.map((c) => c.text).join("  ") };
  });
}

/**
 * Finds the gutter of a two-column page: an x position, in the middle of the page, that many
 * lines have a cell boundary at and almost no text crosses. Returns null for single-column pages.
 */
export function findGutter(lines: Line[], pageWidth: number): number | null {
  if (lines.length < 12) return null;
  const lo = pageWidth * 0.3;
  const hi = pageWidth * 0.7;
  // Candidate gutters: the start of a second cell in lines with exactly two long cells.
  const starts: number[] = [];
  for (const l of lines) {
    if (l.cells.length !== 2) continue;
    const [a, b] = l.cells as [Cell, Cell];
    if (a.text.length < 25 || b.text.length < 25) continue;
    if (b.x0 > lo && b.x0 < hi) starts.push(b.x0);
  }
  if (starts.length < lines.length * 0.35) return null;
  const gutter = median(starts) - 2;
  const crossing = lines.filter((l) => l.cells.some((c) => c.x0 < gutter - 4 && c.x1 > gutter + 4)).length;
  return crossing <= lines.length * 0.1 ? gutter : null;
}

function isTableLine(l: Line): boolean {
  if (l.cells.length < 2) return false;
  const avg = l.cells.reduce((n, c) => n + c.text.length, 0) / l.cells.length;
  // Two long cells side by side are more likely prose than a table row.
  return l.cells.length >= 3 || avg < 40;
}

/** Column positions for a run of table lines: left edges of cells, merged when close. */
function columnAnchors(lines: Line[], fontSize: number): number[] {
  const xs = lines.flatMap((l) => l.cells.map((c) => c.x0)).sort((a, b) => a - b);
  const anchors: number[][] = [];
  for (const x of xs) {
    const last = anchors[anchors.length - 1];
    if (last && x - last[last.length - 1]! < fontSize * 1.5) last.push(x);
    else anchors.push([x]);
  }
  // Ignore anchors only one cell uses when most rows are wider: usually a stray wrapped word.
  const minUse = lines.length >= 4 ? 2 : 1;
  return anchors.filter((a) => a.length >= minUse).map((a) => Math.min(...a));
}

function toRows(lines: Line[], fontSize: number): string[][] {
  const anchors = columnAnchors(lines, fontSize);
  if (anchors.length < 2) return lines.map((l) => l.cells.map((c) => c.text));
  const rows: string[][] = [];
  for (const l of lines) {
    const row = new Array<string>(anchors.length).fill("");
    for (const c of l.cells) {
      let col = 0;
      for (let i = 0; i < anchors.length; i++) if (c.x0 >= anchors[i]! - fontSize * 0.75) col = i;
      row[col] = row[col] ? `${row[col]} ${c.text}` : c.text;
    }
    // A line filling a single cell that is not the first one continues the row above
    // (a cell whose text wrapped onto a second line).
    const filled = row.filter(Boolean).length;
    const prev = rows[rows.length - 1];
    if (prev && filled === 1 && !row[0]) {
      row.forEach((v, i) => {
        if (v) prev[i] = prev[i] ? `${prev[i]} ${v}` : v;
      });
      continue;
    }
    rows.push(row);
  }
  return rows;
}

/** Turns the lines of one column into blocks. */
function linesToBlocks(lines: Line[], page: number, bodySize: number): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let prevY: number | null = null;
  let prevSize = bodySize;

  const flush = () => {
    if (!para.length) return;
    let text = "";
    for (const line of para) {
      if (!text) text = line;
      else if (/[A-Za-z]-$/.test(text) && /^[a-z]/.test(line)) text = text.slice(0, -1) + line;
      else text += " " + line;
    }
    blocks.push({ kind: "text", text, page });
    para = [];
  };

  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;

    // A table: at least two consecutive table-like lines (allowing wrapped continuation lines).
    if (isTableLine(l)) {
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j]!;
        if (isTableLine(next)) j++;
        else if (next.cells.length === 1 && j + 1 < lines.length && isTableLine(lines[j + 1]!) && next.text.length < 40) j++;
        else break;
      }
      const run = lines.slice(i, j).filter((x) => x.cells.length > 0);
      if (run.filter(isTableLine).length >= 2) {
        flush();
        blocks.push({ kind: "table", rows: toRows(run, bodySize), page });
        prevY = run[run.length - 1]!.y;
        i = j;
        continue;
      }
    }

    const isHeading = l.fontSize >= bodySize * 1.2 && l.text.length <= 120 && l.cells.length === 1 && /[A-Za-z]/.test(l.text);
    if (isHeading) {
      flush();
      const level = l.fontSize >= bodySize * 1.6 ? 1 : 2;
      const last = blocks[blocks.length - 1];
      // Headings that wrap onto two lines arrive as two heading lines.
      if (last?.kind === "heading" && prevY !== null && prevY - l.y < l.fontSize * 1.6) last.text += " " + l.text;
      else blocks.push({ kind: "heading", text: l.text, page, level });
      prevY = l.y;
      prevSize = l.fontSize;
      i++;
      continue;
    }

    // New paragraph when the vertical gap is clearly larger than the line spacing.
    if (prevY !== null && para.length && prevY - l.y > Math.max(l.fontSize, prevSize) * 1.75) flush();
    para.push(l.text);
    prevY = l.y;
    prevSize = l.fontSize;
    i++;
  }
  flush();
  return blocks;
}

export function bodyFontSize(lines: Line[]): number {
  // The font size covering the most characters on the page.
  const weight = new Map<number, number>();
  for (const l of lines) {
    const size = Math.round(l.fontSize * 2) / 2;
    weight.set(size, (weight.get(size) ?? 0) + l.text.length);
  }
  let best = 10;
  let bestWeight = -1;
  for (const [size, w] of weight) if (w > bestWeight) [best, bestWeight] = [size, w];
  return best;
}

export function pageToBlocks(lines: Line[], page: number, pageWidth: number, bodySize: number): Block[] {
  const gutter = findGutter(lines, pageWidth);
  if (gutter === null) return linesToBlocks(lines, page, bodySize);
  const left: Line[] = [];
  const right: Line[] = [];
  for (const l of lines) {
    const lc = l.cells.filter((c) => c.x0 < gutter);
    const rc = l.cells.filter((c) => c.x0 >= gutter);
    if (lc.length) left.push({ ...l, cells: lc, text: lc.map((c) => c.text).join("  ") });
    if (rc.length) right.push({ ...l, cells: rc, text: rc.map((c) => c.text).join("  ") });
  }
  return [...linesToBlocks(left, page, bodySize), ...linesToBlocks(right, page, bodySize)];
}

/** Normalises a line for header/footer detection: page numbers and dates vary between pages. */
export function boilerplateKey(text: string): string {
  return text.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
}
