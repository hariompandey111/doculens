import { readFile } from "node:fs/promises";
import { join } from "node:path";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { chunkBlocks, renderTable } from "../src/ingest/chunk.js";
import { detectType, parseFile, scanForFlags, SUPPORTED_TYPES } from "../src/ingest/index.js";
import { buildLines, pageToBlocks } from "../src/ingest/pdf-layout.js";

const fixture = (name: string) => readFile(join(import.meta.dirname, "..", "evals", "fixtures", name));
const pdfChunks = async (name: string) => {
  const parsed = await parseFile(SUPPORTED_TYPES.pdf, await fixture(name));
  return { parsed, chunks: chunkBlocks(parsed.blocks, "Doc") };
};

describe("PDF parsing", () => {
  it("rebuilds tables with their rows and columns", async () => {
    const { chunks } = await pdfChunks("acme-handbook-v1.pdf");
    const table = chunks.find((c) => c.kind === "table" && c.content.includes("Leave type"))!;
    expect(table.content).toContain("| Leave type | Days per year | Notice required |");
    expect(table.content).toContain("| Parental | 90 | 8 weeks |");
    expect(table.pageStart).toBe(1);
    expect(table.section).toBe("1. Annual Leave");
  });

  it("repeats the header row when a table continues onto the next page, and drops headers and footers", async () => {
    const { chunks } = await pdfChunks("warehouse-inventory-report.pdf");
    const tables = chunks.filter((c) => c.kind === "table");
    expect(tables.length).toBeGreaterThanOrEqual(2);
    for (const t of tables) expect(t.content).toContain("| SKU | Item | On hand | Reorder level | Unit cost (USD) |");
    expect(tables.map((t) => t.content).join("\n")).toContain("SKU-4469");
    expect(chunks.map((c) => c.content).join("\n")).not.toContain("Confidential - Page");
    expect(new Set(tables.map((t) => t.pageStart))).toEqual(new Set([1, 2]));
  });

  it("never lets a passage span two pages", async () => {
    const { chunks } = await pdfChunks("acme-handbook-v1.pdf");
    for (const c of chunks) expect(c.pageStart).toBe(c.pageEnd);
  });

  it("reads a two-column page one column at a time", () => {
    const fragments = Array.from({ length: 14 }, (_, i) => [
      { text: `left column line number ${i} with enough words`, x: 40, y: 700 - i * 14, width: 230, fontSize: 10 },
      { text: `right column line number ${i} with enough words`, x: 320, y: 700 - i * 14, width: 230, fontSize: 10 },
    ]).flat();
    const text = pageToBlocks(buildLines(fragments), 1, 595, 10)
      .map((b) => (b.kind === "table" ? "TABLE" : b.text))
      .join(" ");
    expect(text).not.toContain("TABLE");
    expect(text.indexOf("left column line number 13")).toBeLessThan(text.indexOf("right column line number 0"));
  });
});

describe("chunking", () => {
  it("splits a large table by rows and keeps the header on every part", () => {
    const rows = [["Code", "Description"], ...Array.from({ length: 200 }, (_, i) => [`C-${i}`, "a fairly long description of an item"])];
    const chunks = chunkBlocks([{ kind: "table", rows, page: 3 }], "Catalogue");
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) {
      expect(c.content.startsWith(renderTable([rows[0]!]))).toBe(true);
      expect(c.content.length).toBeLessThan(2600);
    }
    expect(chunks.map((c) => c.content).join("\n")).toContain("| C-199 |");
  });

  it("adds the title and section to the searchable text, not to what is shown", () => {
    const [c] = chunkBlocks(
      [
        { kind: "heading", text: "Termination", page: 2, level: 1 },
        { kind: "text", text: "Either side may leave with notice.", page: 2 },
      ],
      "Vendor agreement",
    );
    expect(c!.searchText).toContain("Vendor agreement — Termination");
    expect(c!.content).not.toContain("Vendor agreement");
  });
});

describe("other formats", () => {
  it("parses markdown headings and pipe tables", async () => {
    const parsed = await parseFile(SUPPORTED_TYPES.md, await fixture("it-security-policy.md"));
    const table = parsed.blocks.find((b) => b.kind === "table");
    expect(table).toMatchObject({ rows: [["Severity", "Response time", "Who is told"], ["Critical", "15 minutes", "CISO and CEO"], expect.anything(), expect.anything()] });
  });

  it("parses Word headings and tables", async () => {
    const cell = (t: string) => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`;
    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Intro paragraph about prices.</w:t></w:r></w:p><w:tbl><w:tr>${cell("Plan")}${cell("Price")}</w:tr><w:tr>${cell("Basic")}${cell("10")}</w:tr></w:tbl></w:body></w:document>`);
    const data = await zip.generateAsync({ type: "nodebuffer" });
    expect(detectType("prices.docx", data)).toBe(SUPPORTED_TYPES.docx);
    const parsed = await parseFile(SUPPORTED_TYPES.docx, data);
    expect(parsed.blocks).toContainEqual({ kind: "table", rows: [["Plan", "Price"], ["Basic", "10"]], page: null });
  });

  it("refuses files whose content does not match their extension", async () => {
    expect(detectType("report.pdf", Buffer.from("just text"))).toBeNull();
    expect(detectType("image.png", Buffer.from("\x89PNG"))).toBeNull();
    expect(detectType("notes.txt", Buffer.from([0x41, 0, 0x42]))).toBeNull();
    expect(detectType("contract.pdf", await fixture("vendor-services-agreement.pdf"))).toBe(SUPPORTED_TYPES.pdf);
  });

  it("flags text that gives instructions to an AI, and leaves ordinary documents alone", async () => {
    const vendor = await parseFile(SUPPORTED_TYPES.pdf, await fixture("vendor-services-agreement.pdf"));
    expect(scanForFlags(vendor.blocks)[0]).toContain("page 3");
    const handbook = await parseFile(SUPPORTED_TYPES.pdf, await fixture("acme-handbook-v1.pdf"));
    expect(scanForFlags(handbook.blocks)).toEqual([]);
  });
});
