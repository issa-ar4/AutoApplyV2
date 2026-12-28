import type { AssembledResume } from '../tailor/assemble.ts';

/**
 * The one-page fit, with no model call: while the render runs over a page, drop
 * the lowest-weighted bullet. Low lines go first, then medium, then high. Within
 * a weight, the bullet comes from the entry with the most bullets, last line
 * first. An entry always keeps its first bullet, and the summary and headers are
 * never dropped.
 */

const RANK = { low: 0, medium: 1, high: 2 } as const;

/** The path of the bullet to drop next, or undefined when nothing more can go. */
export function nextBulletToDrop(resume: AssembledResume): string | undefined {
  let best: { path: string; rank: number; size: number; index: number } | undefined;
  for (const entry of [...resume.experience, ...resume.projects, ...resume.education]) {
    entry.bullets.forEach((b, index) => {
      if (index === 0) return;
      const candidate = { path: b.path, rank: RANK[b.weight], size: entry.bullets.length, index };
      if (
        !best ||
        candidate.rank < best.rank ||
        (candidate.rank === best.rank &&
          (candidate.size > best.size ||
            (candidate.size === best.size && candidate.index > best.index)))
      ) {
        best = candidate;
      }
    });
  }
  return best?.path;
}

/** A copy of the resume without the bullet at `path`. */
export function dropBullet(resume: AssembledResume, path: string): AssembledResume {
  const strip = (entries: AssembledResume['experience']) =>
    entries.map((e) => ({ ...e, bullets: e.bullets.filter((b) => b.path !== path) }));
  return {
    ...resume,
    experience: strip(resume.experience),
    projects: strip(resume.projects),
    education: strip(resume.education),
  };
}

export interface FitResult {
  resume: AssembledResume;
  pages: number;
  /** Paths of the bullets dropped to fit, in order. */
  dropped: string[];
  /** False when even the shortest version runs over the target. */
  fits: boolean;
}

/**
 * Drops bullets until `measure` says the resume fits on `maxPages`. `measure`
 * renders and counts pages; the server passes the browser's measurement.
 */
export async function fitToPages(
  resume: AssembledResume,
  measure: (resume: AssembledResume) => Promise<number>,
  maxPages = 1,
): Promise<FitResult> {
  let current = resume;
  const dropped: string[] = [];
  let pages = await measure(current);
  while (pages > maxPages) {
    const path = nextBulletToDrop(current);
    if (!path) return { resume: current, pages, dropped, fits: false };
    current = dropBullet(current, path);
    dropped.push(path);
    pages = await measure(current);
  }
  return { resume: current, pages, dropped, fits: true };
}
