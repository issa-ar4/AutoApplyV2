import type { TailoredResume } from './schema.ts';

export class TailoredEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TailoredEditError';
  }
}

/**
 * The review card's edit: replace one line's text, or remove it. `path` is the
 * line's path as the fabrication check names it ("experience.0.bullets.2",
 * "summary", "skills.3").
 */
export function editTailoredLine(
  tailored: TailoredResume,
  path: string,
  text: string | null,
): TailoredResume {
  const next = JSON.parse(JSON.stringify(tailored)) as TailoredResume;
  const value = text?.trim() ?? null;
  if (path === 'summary') {
    if (!next.summary) throw new TailoredEditError('There is no summary to edit.');
    if (value) next.summary.text = value;
    else delete next.summary;
    return next;
  }
  const bullet = /^(experience|projects|education)\.(\d+)\.bullets\.(\d+)$/.exec(path);
  if (bullet) {
    const [, section, i, j] = bullet;
    const entry = next[section as 'experience'][Number(i)];
    const line = entry?.bullets[Number(j)];
    if (!entry || !line) throw new TailoredEditError(`No line at ${path}.`);
    if (value) line.text = value;
    else entry.bullets.splice(Number(j), 1);
    return next;
  }
  const skill = /^skills\.(\d+)$/.exec(path);
  if (skill) {
    const i = Number(skill[1]);
    if (next.skills[i] === undefined) throw new TailoredEditError(`No skill at ${path}.`);
    if (value) next.skills[i] = value;
    else next.skills.splice(i, 1);
    return next;
  }
  throw new TailoredEditError(`Lines at ${path} can't be edited.`);
}
