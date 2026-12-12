import type { Block, ParsedDocument } from "./types.js";

/** Plain text and Markdown: headings (#), paragraphs split on blank lines, pipe tables. */
export function parseText(data: Buffer): ParsedDocument {
  const raw = data.toString("utf8").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (raw.includes("\u0000")) throw new Error("This file does not look like text.");
  const blocks: Block[] = [];
  let para: string[] = [];
  let table: string[][] = [];

  const flushPara = () => {
    const t = para.join(" ").replace(/\s+/g, " ").trim();
    if (t) blocks.push({ kind: "text", text: t, page: null });
    para = [];
  };
  const flushTable = () => {
    if (table.length) blocks.push({ kind: "table", rows: table, page: null });
    table = [];
  };

  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length > 2) {
      flushPara();
      if (/^\|[\s:|-]+\|$/.test(trimmed)) continue; // the |---|---| separator row
      table.push(trimmed.slice(1, -1).split("|").map((c) => c.trim()));
      continue;
    }
    flushTable();
    if (heading) {
      flushPara();
      blocks.push({ kind: "heading", text: heading[2]!.trim(), page: null, level: heading[1]!.length });
    } else if (!trimmed) {
      flushPara();
    } else if (/^([-*+]|\d+[.)])\s+/.test(trimmed)) {
      // Keep list items on their own lines.
      flushPara();
      blocks.push({ kind: "text", text: trimmed, page: null });
    } else {
      para.push(trimmed);
    }
  }
  flushPara();
  flushTable();
  return { pageCount: null, blocks: mergeListItems(blocks), warnings: [] };
}

/** Consecutive list items become one block so a list is not split into one chunk per bullet. */
function mergeListItems(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const b of blocks) {
    const prev = out[out.length - 1];
    const isItem = b.kind === "text" && /^([-*+]|\d+[.)])\s+/.test(b.text);
    if (isItem && prev?.kind === "text" && /^([-*+]|\d+[.)])\s+/.test(prev.text.split("\n").pop() ?? "")) {
      prev.text += "\n" + b.text;
    } else {
      out.push(b);
    }
  }
  return out;
}
