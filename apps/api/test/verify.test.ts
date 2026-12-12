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
    for (const s of ["## Annual leave", "The leave types are:", "|---|---|", "The documents do not mention parental leave."]) {
      expect(check(s).keep, s).toBe(true);
    }
    expect(verifySentence("| Leave type | Days |", sources, "", { tableHeader: true }).keep).toBe(true);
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

describe("ways an unverified claim could slip through", () => {
  const contract: Source[] = [
    { text: "An early termination fee equal to 25% of the remaining fees is then payable. Personal USB storage devices are prohibited. Laptops must not be shared.", pages: [2] },
  ];
  const c = (s: string, opts?: { tableHeader: boolean }) => verifySentence(s, contract, "Is there a termination fee?", opts);

  it("checks table rows, not only figures; only a header row may be uncited", () => {
    expect(c("| Termination fee | None |").keep).toBe(false);
    expect(c("| Item | Charge |", { tableHeader: true }).keep).toBe(true);
    expect(c("| Termination fee | 25% [1] |").keep).toBe(true);
  });

  it("does not treat a sentence dressed up as a heading or lead-in as structure", () => {
    expect(c("## There is no termination fee").keep).toBe(false);
    expect(c("You will never have to pay any termination fee at all, as follows:").keep).toBe(false);
    expect(c("## Termination fee").keep).toBe(true);
    expect(c("The details are:").keep).toBe(true);
  });

  it("does not let a conclusion ride on a statement that something is missing", () => {
    expect(c("The documents do not mention a fee, so there is none.").keep).toBe(false);
  });

  it("withholds a cited sentence that reverses its source", () => {
    expect(c("There is no early termination fee [1].")).toEqual({ keep: false, reason: "contradicts_source" });
    expect(c("Personal USB storage devices are allowed, not prohibited [1].").keep).toBe(true); // source is also negative
    expect(c("You cannot use personal USB storage devices [1].").keep).toBe(true);
    expect(c("An early termination fee of 25% of the remaining fees is payable [1].").keep).toBe(true);
  });
});
