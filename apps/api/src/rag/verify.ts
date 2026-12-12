import type { VerificationIssue } from "@doclens/shared";

/**
 * Checks an answer sentence by sentence against the sources it cites, before the user sees it.
 *
 * A sentence that states something is shown only if it
 *   1. cites at least one source that exists,
 *   2. contains no number that is missing from the sources it cites, and
 *   3. shares enough of its wording with those sources to plausibly come from them, and
 *   4. does not say "no / not / never" where the sentence it is closest to in the source does not.
 * Anything else is withheld. These are mechanical checks: they catch invented figures, missing
 * or wrong citations, unsupported additions and the plainest reversals. They do not understand
 * meaning: a subtly wrong paraphrase can pass, and the citation is there so the user can check.
 */

export interface Source {
  /** Text the sentence is checked against: passage content, section and document title. */
  text: string;
  pages: number[];
}

export type Verdict =
  | { keep: true; text: string; cited: number[] }
  | { keep: false; reason: VerificationIssue["kind"] };

const ABBREVIATIONS = /(?:\b(?:e\.g|i\.e|etc|vs|approx|incl|excl|no|dr|mr|mrs|ms|inc|ltd|co|st|sec|cl|para|fig|dept)|\b[A-Z])\.$/i;
const MARKER = /\[\s*(\d{1,2}(?:\s*,\s*\d{1,2})*)\s*\]/g;

/**
 * Cuts a token stream into sentences and lines. A sentence is released only once the text after
 * it shows that no more citation markers belong to it.
 */
export class SentenceBuffer {
  private buffer = "";

  push(delta: string): string[] {
    this.buffer += delta;
    const out: string[] = [];
    for (;;) {
      const cut = this.boundary();
      if (cut === null) return out;
      out.push(this.buffer.slice(0, cut));
      this.buffer = this.buffer.slice(cut);
    }
  }

  flush(): string[] {
    const rest = this.buffer;
    this.buffer = "";
    return rest.trim() ? [rest] : [];
  }

  private boundary(): number | null {
    const re = /\n+(?=[^\n])|[.!?]["')*]*(?:[ \t]*\[\s*\d{1,2}(?:\s*,\s*\d{1,2})*\s*\])*[.]?(?=\s)/g;
    for (const m of this.buffer.matchAll(re)) {
      const end = m.index + m[0].length;
      if (m[0].startsWith("\n")) return end;
      const before = this.buffer.slice(0, m.index + 1);
      const line = before.slice(before.lastIndexOf("\n") + 1);
      if (ABBREVIATIONS.test(before) || /^\s*\d{1,3}\.$/.test(line)) continue;
      // Table rows are judged whole, so never split inside one.
      if (line.trimStart().startsWith("|")) continue;
      const after = this.buffer.slice(end);
      const next = /^\s*(\S)/.exec(after);
      if (!next) return null; // wait: a citation may still be coming
      if (next[1] === "[") continue;
      return end + (/^[ \t]*\n*/.exec(after)?.[0].length ?? 0);
    }
    return null;
  }
}

export function numbersIn(text: string): string[] {
  return (text.match(/\d+(?:,\d{2,3})*(?:\.\d+)?/g) ?? []).map((n) => String(Number(n.replace(/,/g, ""))));
}

const STOP = new Set(
  "that this these those with from have has had will would shall should must may might can could their there they them then than when where which while about into over under after before also only each every other such more most some any your yours our its his her been being does document documents source sources states says according".split(" "),
);
const stems = (text: string) =>
  (text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !STOP.has(w)).map((w) => w.slice(0, 5));

const ABSENCE =
  /\b(documents?|sources?|passages?|policy|handbook|agreement|contract|report)\b[^.]{0,40}\b(do(es)? not|don't|doesn't)\s+(say|mention|cover|specify|state|include|contain|provide|address|indicate)|\bnot (mentioned|covered|specified|stated|addressed) in\b|\bno information\b/i;
/** Words that would let a conclusion ride along with "the documents do not say". */
const CONCLUDES = /\b(but|however|so|therefore|which means|meaning|thus|hence|although|though|instead|only)\b/i;
const NEGATION = /\b(no|not|never|none|nothing|without|cannot|neither|nor|prohibited|forbidden|excluded|ineligible|unable|denied)\b|n't\b/i;

/** A statement that the documents do not cover something, with no figures or conclusions. */
export function isPlainAbsence(sentence: string): boolean {
  return ABSENCE.test(sentence) && !/\d/.test(sentence) && !CONCLUDES.test(sentence);
}

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/**
 * Headings, lead-ins and table header rows carry no claim and need no citation, but only when
 * they are short and assert nothing: otherwise they would be a way around the check.
 */
function isStructure(bare: string, tableHeader: boolean): boolean {
  if (!bare || /^\|?[\s:|-]+\|?$/.test(bare)) return true;
  if (/\d/.test(bare)) return false;
  if (bare.startsWith("|")) return tableHeader && bare.split("|").every((cell) => wordCount(cell) <= 6);
  const label = /^#{1,6}\s/.test(bare) || /:\**$/.test(bare);
  return label && wordCount(bare.replace(/^#{1,6}\s/, "")) <= 8 && !NEGATION.test(bare);
}

/** A negated claim whose closest sentence in the cited sources is not negated. */
function contradicts(claim: string, sources: Source[]): boolean {
  if (!NEGATION.test(claim) || ABSENCE.test(claim)) return false;
  const words = stems(claim);
  if (words.length < 2) return false;
  let best = { score: 0, negated: false };
  for (const source of sources) {
    for (const sentence of source.text.split(/\n|(?<=[.!?])\s+/)) {
      const set = new Set(stems(sentence));
      const score = words.filter((w) => set.has(w)).length / words.length;
      const negated = NEGATION.test(sentence);
      if (score > best.score || (score === best.score && negated)) best = { score, negated };
    }
  }
  return best.score >= 0.6 && !best.negated;
}

export function verifySentence(
  sentence: string,
  sources: Source[],
  question: string,
  options: { tableHeader?: boolean } = {},
): Verdict {
  const cited: number[] = [];
  let unknown = false;
  const text = sentence.replace(MARKER, (_, list: string) => {
    return list
      .split(",")
      .map((s) => Number(s.trim()))
      .map((n) => {
        if (n < 1 || n > sources.length) {
          unknown = true;
          return "";
        }
        if (!cited.includes(n)) cited.push(n);
        return `[${n}]`;
      })
      .join("");
  });

  const bare = text
    .replace(MARKER, "")
    .replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+/, "") // list markers are not claims
    .trim();

  if (isStructure(bare, options.tableHeader ?? false)) return { keep: true, text, cited };

  const numbers = numbersIn(bare);
  if (!cited.length) {
    // Saying what is missing needs no source, as long as no figures come with it.
    if (isPlainAbsence(bare)) return { keep: true, text, cited };
    return { keep: false, reason: unknown ? "unknown_source" : "uncited_sentence" };
  }

  const used = cited.map((n) => sources[n - 1]!);
  const allowed = new Set([...used.flatMap((s) => [...numbersIn(s.text), ...s.pages.map(String)]), ...numbersIn(question)]);
  if (numbers.some((n) => !allowed.has(n))) return { keep: false, reason: "number_not_in_source" };

  const claim = stems(bare);
  if (claim.length >= 4) {
    const support = new Set(used.flatMap((s) => stems(s.text)));
    for (const w of stems(question)) support.add(w);
    if (claim.filter((w) => support.has(w)).length / claim.length < 0.25) return { keep: false, reason: "weak_support" };
  }
  if (contradicts(bare, used)) return { keep: false, reason: "contradicts_source" };
  return { keep: true, text, cited };
}

const REASONS: Record<VerificationIssue["kind"], string> = {
  uncited_sentence: "had no source",
  unknown_source: "cited a source that does not exist",
  number_not_in_source: "contained a figure that is not in the cited passage",
  weak_support: "did not match the cited passage",
  contradicts_source: "appeared to contradict the cited passage",
};

/** What was left out, in plain words. The withheld text itself is never stored or shown. */
export function describeWithheld(reasons: VerificationIssue["kind"][]): VerificationIssue[] {
  const counts = new Map<VerificationIssue["kind"], number>();
  for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  return [...counts].map(([kind, n]) => ({
    kind,
    detail: `${n} ${n === 1 ? "statement was" : "statements were"} left out because ${n === 1 ? "it" : "they"} ${REASONS[kind]}.`,
  }));
}
