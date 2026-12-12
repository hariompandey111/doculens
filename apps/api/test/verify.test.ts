import { describe, expect, it } from "vitest";
import { describeWithheld, SentenceBuffer, verifySentence, type Source } from "../src/rag/verify.js";

const sources: Source[] = [
  { text: "Full-time employees receive 18 days of paid annual leave per calendar year. Unused days expire on 31 March.", pages: [1] },
  { text: "Hosting fee is 4,200 USD per month with a 99.9% uptime target.", pages: [4] },
];
const check = (s: string, q = "How many days of leave?") => verifySentence(s, sources, q);

describe("sentence checks", () => {
  it("keeps a cited sentence whose figures are in the source", () => {
    expect(check("Full-time employees receive 18 days of paid leave [1].")).toMatchObject({ keep: true, cited: [1] });
    expect(check("Hosting costs 4200 USD a month, on page 4 [2].")).toMatchObject({ keep: true });
    expect(check("The uptime target for hosting is 99.9% [1, 2].")).toMatchObject({ keep: true, cited: [1, 2] });
  });

  it("withholds a figure that is not in the cited source", () => {
    expect(check("Full-time employees receive 25 days of paid leave [1].")).toEqual({ keep: false, reason: "number_not_in_source" });
    // Right figure, wrong source.
    expect(check("Full-time employees receive 18 days of paid leave [2].")).toEqual({ keep: false, reason: "number_not_in_source" });
  });

  it("withholds uncited claims and citations of sources that do not exist", () => {
    expect(check("Employees can take as much leave as they like.")).toEqual({ keep: false, reason: "uncited_sentence" });
    expect(check("Yes.")).toEqual({ keep: false, reason: "uncited_sentence" });
    expect(check("Employees receive paid annual leave [9].")).toEqual({ keep: false, reason: "unknown_source" });
  });

  it("withholds a cited sentence that has nothing to do with its source", () => {
    expect(check("The company provides free gym membership and dental insurance [1].")).toEqual({ keep: false, reason: "weak_support" });
  });

  it("allows structure and statements of what is missing", () => {
    for (const s of ["## Annual leave", "The leave types are:", "|---|---|", "| Leave type | Days |", "The documents do not mention parental leave."]) {
      expect(check(s).keep, s).toBe(true);
    }
    expect(check("The documents do not mention it, but it is usually 10 days.").keep).toBe(false);
  });
});

describe("splitting a stream into sentences", () => {
  const split = (text: string, size = 3) => {
    const buffer = new SentenceBuffer();
    const out: string[] = [];
    for (let i = 0; i < text.length; i += size) out.push(...buffer.push(text.slice(i, i + size)));
    out.push(...buffer.flush());
    return out.map((s) => s.trim()).filter(Boolean);
  };

  it("keeps trailing citations with their sentence, whatever the chunking", () => {
    for (const size of [1, 2, 5, 40]) {
      expect(split("Leave is 18 days [1]. Fees are 4,200. [2] Rates e.g. 1.5% apply [2].", size)).toEqual([
        "Leave is 18 days [1].",
        "Fees are 4,200. [2]",
        "Rates e.g. 1.5% apply [2].",
      ]);
    }
  });

  it("keeps lists and table rows on their own lines", () => {
    expect(split("Types:\n- Sick. 10 days [1]\n| A. B | 1 [2] |\n1. First item [1]")).toEqual([
      "Types:",
      "- Sick.",
      "10 days [1]",
      "| A. B | 1 [2] |",
      "1. First item [1]",
    ]);
  });
});

it("reports what was withheld without repeating it", () => {
  expect(describeWithheld(["uncited_sentence", "uncited_sentence"])).toEqual([
    { kind: "uncited_sentence", detail: "2 statements were left out because they had no source." },
  ]);
});
