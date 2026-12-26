import type { JobPosting } from '../jobs/schema.ts';

/**
 * The free keyword prefilter: how many of a posting's requirement words appear in
 * the resume. Only used to trim a long list before paid scoring.
 */

const STOPWORDS = new Set(
  (
    'a an and are as at be by for from has have in is it of on or our the to with you your we will ' +
    'experience years year plus strong ability skills skill knowledge working work using use ' +
    'including such other etc preferred required requirement requirements nice bonus must ' +
    'least minimum degree equivalent related relevant similar good great excellent team'
  ).split(' '),
);

/** Lower-case words, keeping tech names like c++, c#, .net, node.js. */
export function keywords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9+#.]*[a-z0-9+#]|[a-z0-9]/g) ?? [])
    .map((w) => w.replace(/\.$/, ''))
    .filter((w) => w.length > 1 && !STOPWORDS.has(w) && !/^[\d+#.]+$/.test(w));
}

const stem = (w: string) =>
  w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;

/**
 * Share of requirement keywords the resume covers, 0 to 1. Must-haves count
 * twice. A posting with no listed requirements uses its title.
 */
export function keywordOverlap(
  resumeText: string,
  posting: Pick<JobPosting, 'title' | 'mustHave' | 'niceToHave'>,
): number {
  const resume = new Set(keywords(resumeText).map(stem));
  const weighted: [string, number][] = [];
  const add = (texts: string[], weight: number) => {
    for (const w of new Set(texts.flatMap(keywords).map(stem))) weighted.push([w, weight]);
  };
  add(posting.mustHave, 2);
  add(posting.niceToHave, 1);
  if (weighted.length === 0) add([posting.title], 1);
  const total = weighted.reduce((sum, [, w]) => sum + w, 0);
  if (total === 0) return 0;
  return weighted.reduce((sum, [word, w]) => sum + (resume.has(word) ? w : 0), 0) / total;
}

/**
 * Keeps the `keep` best-overlapping items, in their original order. Ties keep
 * the earlier item.
 */
export function prefilter<T>(
  items: T[],
  keep: number,
  score: (item: T) => number,
): { kept: T[]; dropped: { item: T; score: number }[] } {
  if (items.length <= keep) return { kept: items, dropped: [] };
  const scored = items.map((item, index) => ({ item, index, score: score(item) }));
  const best = new Set(
    [...scored]
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, keep)
      .map((s) => s.index),
  );
  return {
    kept: scored.filter((s) => best.has(s.index)).map((s) => s.item),
    dropped: scored.filter((s) => !best.has(s.index)).map(({ item, score }) => ({ item, score })),
  };
}
