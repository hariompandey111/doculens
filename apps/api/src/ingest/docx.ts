import mammoth from "mammoth";
import { parse, type HTMLElement } from "node-html-parser";
import type { Block, ParsedDocument } from "./types.js";

/** DOCX via mammoth's HTML output, which keeps headings, lists and tables. DOCX has no pages. */
export async function parseDocx(data: Buffer): Promise<ParsedDocument> {
  let html: string;
  const warnings: string[] = [];
  try {
    const result = await mammoth.convertToHtml({ buffer: data }, { includeDefaultStyleMap: true });
    html = result.value;
  } catch {
    throw new Error("This file could not be read as a Word document. It may be damaged, or an older .doc file.");
  }
  const root = parse(html);
  const blocks: Block[] = [];
  walk(root, blocks);
  return { pageCount: null, blocks, warnings };
}

const text = (el: HTMLElement) => el.textContent.replace(/\s+/g, " ").trim();

function walk(node: HTMLElement, blocks: Block[]) {
  for (const el of node.childNodes as HTMLElement[]) {
    if (!el.tagName) continue;
    const tag = el.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      const t = text(el);
      if (t) blocks.push({ kind: "heading", text: t, page: null, level: Number(tag[1]) });
    } else if (tag === "p") {
      const t = text(el);
      if (t) blocks.push({ kind: "text", text: t, page: null });
    } else if (tag === "ul" || tag === "ol") {
      const items = el.querySelectorAll("li").map((li) => `- ${text(li)}`).filter((s) => s.length > 2);
      if (items.length) blocks.push({ kind: "text", text: items.join("\n"), page: null });
    } else if (tag === "table") {
      const rows = el
        .querySelectorAll("tr")
        .map((tr) => tr.querySelectorAll("td, th").map(text))
        .filter((r) => r.some(Boolean));
      if (rows.length) blocks.push({ kind: "table", rows, page: null });
    } else {
      walk(el, blocks);
    }
  }
}
