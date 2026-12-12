/**
 * A filename with version markers stripped, so "Handbook v2 (final).pdf" and
 * "handbook_v3.pdf" compare equal. Used only to ask the user, never to replace anything.
 */
export function nameKey(filename: string): string {
  const base = filename.toLowerCase().replace(/\.[a-z0-9]{1,8}$/, "").replace(/[_\-.]+/g, " ");
  const key = base
    .replace(/\(\s*\d+\s*\)/g, " ")
    .replace(/\b(v|ver|version|rev)\s*\d+(\s+\d+)*\b/g, " ")
    .replace(/\b(final|draft|copy|new|old|latest|updated|revised|signed)\b/g, " ")
    .replace(/\b(19|20)\d\d(\s?\d\d){0,2}\b/g, " ")
    .replace(/(\s+\d+)+\s*$/, "")
    .replace(/[()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return key || base.trim();
}
