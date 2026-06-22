// Small Levenshtein distance for "did you mean" key-typo suggestions.

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n]!;
}

/** The closest candidate to `word` within an edit-distance budget, or null. */
export function closest(word: string, candidates: Iterable<string>): string | null {
  const max = word.length <= 4 ? 1 : 2;
  let best: string | null = null;
  let bestDist = max + 1;
  for (const c of candidates) {
    if (c === word) return null; // exact match, no typo
    const d = levenshtein(word.toLowerCase(), c.toLowerCase());
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return bestDist <= max ? best : null;
}
