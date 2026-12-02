/** Normalize people names for exact / fuzzy matching. */
export function normalizePersonName(value: string | null | undefined): string {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function nameTokens(value: string | null | undefined): string[] {
  const normalized = normalizePersonName(value);
  return normalized ? normalized.split(" ").filter(Boolean) : [];
}

/** Classic Levenshtein edit distance. */
export function levenshteinDistance(left: string, right: string): number {
  const a = left;
  const b = right;
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const rows = a.length + 1;
  const cols = b.length + 1;
  const matrix: number[][] = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => 0)
  );

  for (let i = 0; i < rows; i += 1) matrix[i][0] = i;
  for (let j = 0; j < cols; j += 1) matrix[0][j] = j;

  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }

  return matrix[a.length][b.length];
}

/** Similarity in [0, 1] from Levenshtein distance. */
export function levenshteinSimilarity(left: string, right: string): number {
  const a = normalizePersonName(left);
  const b = normalizePersonName(right);
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  const distance = levenshteinDistance(a, b);
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return Math.max(0, 1 - distance / maxLen);
}

function tokenSetScore(leftTokens: string[], rightTokens: string[]): number {
  if (leftTokens.length === 0 || rightTokens.length === 0) return 0;

  let matched = 0;
  const used = new Set<number>();
  for (const token of leftTokens) {
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < rightTokens.length; i += 1) {
      if (used.has(i)) continue;
      const score = levenshteinSimilarity(token, rightTokens[i]);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestScore >= 0.8) {
      used.add(bestIdx);
      matched += 1;
    }
  }

  return matched / Math.max(leftTokens.length, rightTokens.length);
}

/**
 * Combined fuzzy score for worker display names.
 * Prefers first/last token agreement and tolerates minor spelling differences.
 */
export function personNameSimilarity(
  left: string | null | undefined,
  right: string | null | undefined
): number {
  const a = normalizePersonName(left);
  const b = normalizePersonName(right);
  if (!a || !b) return 0;
  if (a === b) return 1;

  const leftTokens = a.split(" ").filter(Boolean);
  const rightTokens = b.split(" ").filter(Boolean);
  const reversedRight = [...rightTokens].reverse().join(" ");
  const reversedLeft = [...leftTokens].reverse().join(" ");

  const full = Math.max(
    levenshteinSimilarity(a, b),
    levenshteinSimilarity(a, reversedRight),
    levenshteinSimilarity(reversedLeft, b)
  );
  const tokens = tokenSetScore(leftTokens, rightTokens);

  let firstLastBonus = 0;
  if (leftTokens.length >= 2 && rightTokens.length >= 2) {
    const firstHit =
      levenshteinSimilarity(leftTokens[0], rightTokens[0]) >= 0.85 ||
      levenshteinSimilarity(leftTokens[0], rightTokens[rightTokens.length - 1]) >=
        0.85;
    const lastHit =
      levenshteinSimilarity(
        leftTokens[leftTokens.length - 1],
        rightTokens[rightTokens.length - 1]
      ) >= 0.85 ||
      levenshteinSimilarity(leftTokens[leftTokens.length - 1], rightTokens[0]) >=
        0.85;
    if (firstHit && lastHit) firstLastBonus = 0.12;
  }

  return Math.min(1, Math.max(full, tokens) + firstLastBonus);
}

/** Default threshold for "close match" suggestions. */
export const CLOSE_NAME_MATCH_THRESHOLD = 0.78;
