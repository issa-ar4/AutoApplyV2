import { allBullets } from '../resume/assign.ts';
import type { MasterResume } from '../resume/schema.ts';
import type { TailoredResume } from './schema.ts';

/**
 * The fabrication check: anything in a generated line that its sources don't
 * support gets a flag. Used for tailored resumes now, and for form answers and
 * emails later, through `checkLine`.
 */

export const FLAG_KINDS = [
  'number',
  'date',
  'employer',
  'degree',
  'certification',
  'skill',
  'source',
] as const;
export type FlagKind = (typeof FLAG_KINDS)[number];

export interface FabricationFlag {
  /** Stable within one check, like "experience.0.bullets.2:number:80%". */
  id: string;
  /** Where the line is, like "experience.0.bullets.2" or "summary". */
  path: string;
  kind: FlagKind;
  /** The value that isn't supported. */
  value: string;
  message: string;
  /** Set when the user accepts the line as it is. */
  accepted?: boolean;
}

const lower = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');

/** Numbers as written, normalised: "1,200" → "1200", "70 %" → "70%", "$4M" → "$4m". */
export function numbersIn(text: string): string[] {
  const out: string[] = [];
  const re = /(\$|€|£)?\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?(%|bn|mm|k|m|b|x)?(?![a-z0-9])/gi;
  for (const match of text.matchAll(re)) {
    const [, currency = '', digits = '', unit = ''] = match;
    out.push(`${currency}${digits.replace(/,/g, '')}${unit.toLowerCase()}`);
  }
  return out;
}

/** The bare value of a number token, for comparing "70%" with "70 percent". */
const bare = (n: string) => n.replace(/[$€£%a-z]/gi, '');

const YEAR = /\b(19|20)\d{2}\b/;

// Only unambiguous forms: "MS" and "MA" are also Microsoft and Massachusetts.
const DEGREES = [
  'bachelor',
  "bachelor's",
  "master's",
  'master of',
  'doctorate',
  'phd',
  'ph.d',
  'mba',
  'basc',
  'bsc',
  'b.sc',
  'bcom',
  'beng',
  'b.eng',
  'msc',
  'm.sc',
  'masc',
  'meng',
  'm.eng',
  'diploma',
  'associate degree',
];

const CERTIFICATIONS = [
  'pmp',
  'capm',
  'cpa',
  'cfa',
  'cma',
  'csm',
  'scrum master',
  'six sigma',
  'green belt',
  'black belt',
  'yellow belt',
  'aws certified',
  'azure certified',
  'pl-300',
  'p.eng',
  'peng',
  'eit',
  'itil',
  'ccna',
  'ccnp',
  'security+',
  'cissp',
  'comptia',
  'google certified',
  'certified',
  'certification',
  'licensed',
  'license',
];

const phrase = (term: string) =>
  new RegExp(`(^|[^a-z0-9+#])${lower(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9+#])`);

/** True when `term` appears in `text` as a whole word or phrase, any case. */
export function mentions(text: string, term: string): boolean {
  return phrase(term).test(lower(text));
}

export interface CheckContext {
  /** Text the line may rely on: its cited bullets and its own entry's header. */
  sources: string;
  /** All of the master resume, as text: degrees, certifications and skills can come from anywhere in it. */
  master: string;
  /** Employers and schools in the master, to catch a line borrowing another one. */
  employers: string[];
  /** Skill-like terms to watch for: the master's skills plus the posting's keywords. */
  skillTerms: string[];
}

/** Flags for one generated line. */
export function checkLine(path: string, line: string, ctx: CheckContext): FabricationFlag[] {
  const flags: FabricationFlag[] = [];
  const add = (kind: FlagKind, value: string, message: string) => {
    const id = `${path}:${kind}:${lower(value)}`;
    if (!flags.some((f) => f.id === id)) flags.push({ id, path, kind, value, message });
  };

  const sourceNumbers = new Set(numbersIn(ctx.sources).flatMap((n) => [n, bare(n)]));
  for (const n of numbersIn(line)) {
    if (sourceNumbers.has(n) || sourceNumbers.has(bare(n))) continue;
    const kind = YEAR.test(n) && n.length === 4 ? 'date' : 'number';
    add(kind, n, `"${n}" isn't in the lines this one came from.`);
  }

  const sourceLower = lower(ctx.sources);
  for (const employer of ctx.employers) {
    if (mentions(line, employer) && !sourceLower.includes(lower(employer))) {
      add('employer', employer, `${employer} isn't where this line's work was done.`);
    }
  }

  for (const degree of DEGREES) {
    if (mentions(line, degree) && !mentions(ctx.master, degree)) {
      add('degree', degree, `Your resume doesn't list a ${degree} degree.`);
    }
  }

  for (const cert of CERTIFICATIONS) {
    if (mentions(line, cert) && !mentions(ctx.master, cert)) {
      add('certification', cert, `Your resume doesn't list "${cert}".`);
    }
  }

  for (const skill of ctx.skillTerms) {
    if (skill.length > 1 && mentions(line, skill) && !mentions(ctx.master, skill)) {
      add('skill', skill, `Your resume doesn't show ${skill}.`);
    }
  }
  return flags;
}

function entryHeader(entry: Record<string, unknown>): string {
  return [
    'employer',
    'title',
    'institution',
    'degree',
    'field',
    'name',
    'role',
    'location',
    'start',
    'end',
  ]
    .map((k) => entry[k])
    .filter((v): v is string => typeof v === 'string')
    .join(' ');
}

/** The master resume as one block of text, for "is this anywhere in it" checks. */
export function masterText(master: MasterResume): string {
  const parts: string[] = [master.contact.name, master.summary ?? ''];
  for (const group of [master.experience, master.education, master.projects]) {
    for (const entry of group) {
      parts.push(entryHeader(entry as unknown as Record<string, unknown>));
      parts.push(...entry.bullets.map((b) => b.text));
    }
  }
  for (const s of master.skills) parts.push(s.category ?? '', ...s.items);
  for (const c of master.certifications) parts.push(c.name, c.issuer ?? '', c.date ?? '');
  parts.push(...master.other.map((b) => b.text));
  return parts.filter(Boolean).join('\n');
}

/**
 * Checks a tailored resume against the master. Beyond the line checks, it flags
 * bullets that cite nothing, cite a bullet that doesn't exist, or cite a bullet
 * from a different entry, and skills that aren't in the master's skills.
 */
export function checkTailored(
  tailored: TailoredResume,
  master: MasterResume,
  postingKeywords: string[] = [],
): FabricationFlag[] {
  const bullets = new Map(
    allBullets(master).map(({ entryId, bullet }) => [bullet.id, { entryId, text: bullet.text }]),
  );
  const entries = new Map<string, Record<string, unknown>>();
  for (const group of [master.experience, master.education, master.projects]) {
    for (const e of group) entries.set(e.id, e as unknown as Record<string, unknown>);
  }
  const all = masterText(master);
  const masterSkills = master.skills.flatMap((s) => s.items);
  const ctxBase = {
    master: all,
    employers: [
      ...master.experience.map((e) => e.employer),
      ...master.education.map((e) => e.institution),
    ],
    skillTerms: [...new Set([...masterSkills, ...postingKeywords])],
  };
  const flags: FabricationFlag[] = [];

  const citeCheck = (path: string, sourceIds: string[], entryId?: string): string => {
    const texts: string[] = [];
    if (sourceIds.length === 0) {
      flags.push({
        id: `${path}:source:none`,
        path,
        kind: 'source',
        value: '',
        message: 'This line cites no line of your resume.',
      });
    }
    for (const id of sourceIds) {
      const b = bullets.get(id);
      if (!b) {
        flags.push({
          id: `${path}:source:${id}`,
          path,
          kind: 'source',
          value: id,
          message: `This line cites ${id}, which isn't in your resume.`,
        });
      } else if (entryId && b.entryId !== entryId) {
        flags.push({
          id: `${path}:source:${id}`,
          path,
          kind: 'source',
          value: id,
          message: 'This line cites work from a different job or project.',
        });
      } else texts.push(b.text);
    }
    return texts.join('\n');
  };

  if (tailored.summary) {
    const cited = citeCheck('summary', tailored.summary.sourceIds);
    // A summary may draw on the master summary and every header too.
    const sources = [cited, master.summary ?? '', ...[...entries.values()].map(entryHeader)].join(
      '\n',
    );
    flags.push(...checkLine('summary', tailored.summary.text, { ...ctxBase, sources }));
  }

  for (const section of ['experience', 'projects', 'education'] as const) {
    tailored[section].forEach((entry, i) => {
      const master_ = entries.get(entry.entryId);
      if (!master_) {
        flags.push({
          id: `${section}.${i}:source:${entry.entryId}`,
          path: `${section}.${i}`,
          kind: 'source',
          value: entry.entryId,
          message: `This entry, ${entry.entryId}, isn't in your resume.`,
        });
        return;
      }
      entry.bullets.forEach((bullet, j) => {
        const path = `${section}.${i}.bullets.${j}`;
        const cited = citeCheck(path, bullet.sourceIds, entry.entryId);
        const sources = `${entryHeader(master_)}\n${cited}`;
        flags.push(...checkLine(path, bullet.text, { ...ctxBase, sources }));
      });
    });
  }

  const known = new Set(masterSkills.map(lower));
  tailored.skills.forEach((skill, i) => {
    if (!known.has(lower(skill))) {
      flags.push({
        id: `skills.${i}:skill:${lower(skill)}`,
        path: `skills.${i}`,
        kind: 'skill',
        value: skill,
        message: `${skill} isn't in your resume's skills.`,
      });
    }
  });

  const certIds = new Set(master.certifications.map((c) => c.id));
  tailored.certificationIds.forEach((id, i) => {
    if (!certIds.has(id)) {
      flags.push({
        id: `certifications.${i}:certification:${id}`,
        path: `certifications.${i}`,
        kind: 'certification',
        value: id,
        message: `Certification ${id} isn't in your resume.`,
      });
    }
  });
  return flags;
}

/** Flags still open: not accepted by the user. Any open flag blocks Apply. */
export function openFlags(flags: FabricationFlag[]): FabricationFlag[] {
  return flags.filter((f) => !f.accepted);
}

/**
 * Runs the check again after an edit, keeping the user's acceptance of any flag
 * that is still raised by the same value on the same line.
 */
export function recheck(
  tailored: TailoredResume,
  master: MasterResume,
  previous: FabricationFlag[],
  postingKeywords: string[] = [],
): FabricationFlag[] {
  const accepted = new Set(previous.filter((f) => f.accepted).map((f) => f.id));
  return checkTailored(tailored, master, postingKeywords).map((f) =>
    accepted.has(f.id) ? { ...f, accepted: true } : f,
  );
}
