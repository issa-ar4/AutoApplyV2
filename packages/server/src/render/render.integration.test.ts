import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assignIds,
  extractedResumeSchema,
  jobPostingSchema,
  tailorOutputSchema,
  type ExtractedPosting,
} from '@autoapply/core';
import mammoth from 'mammoth';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../db/client.ts';
import { createResume, getMasterResume, getResume, upsertJob } from '../db/repos/jobs.ts';
import type { JsonObject } from '../db/schema.ts';
import { memoryDb } from '../db/test/helpers.ts';
import { EstimateService } from '../estimate/service.ts';
import { FakeTokenCounter } from '../estimate/token-counter.ts';
import { FakeLlmClient } from '../llm/fake.ts';
import { LlmGateway } from '../llm/gateway.ts';
import { TailorService, tailoredRecordSchema } from '../tailor/service.ts';
import type { PdfEngine } from './pdf.ts';
import { RenderError, RenderService } from './service.ts';

function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('Expected a value');
  return value;
}

const fixtures = new URL('../../../../tests/fixtures/', import.meta.url);
const json = (path: string) =>
  JSON.parse(readFileSync(new URL(path, fixtures), 'utf8')) as Record<string, unknown>;

const master = assignIds(extractedResumeSchema.parse(json('resumes/robin-vale.extracted.json')));
const output = tailorOutputSchema.parse(json('tailor/northwind-analyst.output.json'));
const reading = (json('postings/extracted.json') as Record<string, ExtractedPosting>)[
  'Data Analyst, Plant Operations'
];

/** Counts pages from the number of bullet lines, so tests don't need a browser. */
class LineCountEngine implements PdfEngine {
  readonly measured: number[] = [];
  private readonly linesPerPage: number;
  constructor(linesPerPage: number) {
    this.linesPerPage = linesPerPage;
  }
  pageCount(html: string) {
    const lines = (html.match(/<li\b/g) ?? []).length;
    this.measured.push(lines);
    return Promise.resolve(Math.max(1, Math.ceil(lines / this.linesPerPage)));
  }
  pdf(html: string) {
    return Promise.resolve(new TextEncoder().encode(`%PDF-1.7 fake\n${html.length}`));
  }
  close() {
    return Promise.resolve();
  }
}

let h: DbHandle;
let dataDir: string;
let tailoredId: string;

beforeEach(() => {
  h = memoryDb();
  dataDir = mkdtempSync(join(tmpdir(), 'autoapply-render-'));
  const masterRow = createResume(h.db, { kind: 'master', data: master as unknown as JsonObject });
  const url = 'https://boards.greenhouse.io/northwindrobotics/jobs/4012345';
  const posting = jobPostingSchema.parse({
    ...reading,
    source: 'greenhouse',
    url,
    description: 'x',
  });
  const job = upsertJob(h.db, {
    url,
    canonicalUrl: url,
    board: 'greenhouse',
    company: posting.company,
    title: posting.title,
    posting: posting as unknown as JsonObject,
  }).job;
  tailoredId = createResume(h.db, {
    kind: 'tailored',
    jobId: job.id,
    sourceId: masterRow.id,
    data: { ...output, flags: [], watchTerms: [] } as unknown as JsonObject,
  }).id;
});
afterEach(() => {
  h.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const service = (engine: PdfEngine) =>
  new RenderService({
    db: h.db,
    dataDir,
    engine,
    now: () => new Date('2026-12-28T12:00:00Z'),
  });

describe('rendering a tailored resume', () => {
  it('writes a named PDF and DOCX and records them on the resume', async () => {
    const result = await service(new LineCountEngine(20)).render(tailoredId);
    const name = 'Robin_Vale_NorthwindRobotics_DataAnalystPlantOperations';
    expect(result).toMatchObject({
      fileName: `${name}.pdf`,
      pdfPath: join('renders', tailoredId, `${name}.pdf`),
      docxPath: join('renders', tailoredId, `${name}.docx`),
      pages: 1,
      fits: true,
      dropped: [],
      renderedAt: '2026-12-28T12:00:00.000Z',
    });
    const pdf = join(dataDir, result.pdfPath);
    expect(readFileSync(pdf, 'utf8')).toMatch(/^%PDF/);
    if (process.platform !== 'win32') expect(statSync(pdf).mode & 0o777).toBe(0o600);

    const row = must(getResume(h.db, tailoredId));
    expect(row).toMatchObject({ filePath: result.pdfPath, mimeType: 'application/pdf' });
    expect(tailoredRecordSchema.parse(row.data).render?.fileName).toBe(`${name}.pdf`);
  });

  it('writes a DOCX with the same text in the same order', async () => {
    const result = await service(new LineCountEngine(20)).render(tailoredId);
    const { value: text } = await mammoth.extractRawText({
      buffer: readFileSync(join(dataDir, result.docxPath)),
    });
    const order = [
      'Robin Vale',
      'robin.vale@example.test | 416-555-0142 | Toronto, ON | github.com/robinvale-example',
      'SUMMARY',
      'EXPERIENCE',
      'Data Analyst, Northwind Robotics',
      'Toronto, ON | May 2024 – Present',
      'Built 14 Power BI dashboards tracking production downtime across 3 plants',
      'Operations Analyst Intern, Blue Heron Foods',
      'EDUCATION',
      'University of Lakeshore, BASc, Industrial Engineering',
      'SKILLS',
      'SQL, Power BI, Python, pandas, Lean Six Sigma',
      'CERTIFICATIONS',
      'Lean Six Sigma Green Belt, Example Quality Institute (2023)',
    ];
    let at = -1;
    for (const line of order) {
      const next = text.indexOf(line, at + 1);
      expect(next, line).toBeGreaterThan(at);
      at = next;
    }
    expect(text).not.toContain("Dean's List");
  });

  it('drops the lowest-weighted lines until it fits on one page', async () => {
    const engine = new LineCountEngine(3);
    const result = await service(engine).render(tailoredId);
    // Four lines: high, high, medium in the first job and one low line that is the
    // internship's only bullet, which is kept. So the medium line goes.
    expect(result.dropped).toEqual(['experience.0.bullets.2']);
    expect(result).toMatchObject({ pages: 1, fits: true });
    expect(engine.measured).toEqual([4, 3]);
    expect(must(result.resume.experience[0]).bullets).toHaveLength(2);
  });

  it('says so when even the shortest version runs over', async () => {
    const result = await service(new LineCountEngine(1)).render(tailoredId);
    expect(result.fits).toBe(false);
    expect(result.pages).toBe(2);
  });

  it('forgets the render once a line is edited', async () => {
    await service(new LineCountEngine(20)).render(tailoredId);
    const fake = new FakeLlmClient();
    const estimates = new EstimateService({ db: h.db, counter: new FakeTokenCounter(() => 1) });
    const tailor = new TailorService({
      db: h.db,
      gateway: new LlmGateway({ client: fake, db: h.db }),
      estimates,
    });
    tailor.editLine(tailoredId, 'experience.0.bullets.2', null);
    expect(
      tailoredRecordSchema.parse(must(getResume(h.db, tailoredId)).data).render,
    ).toBeUndefined();
  });

  it('refuses anything that is not a tailored resume', async () => {
    const masterId = must(getMasterResume(h.db)).id;
    await expect(service(new LineCountEngine(20)).render(masterId)).rejects.toThrow(RenderError);
    await expect(service(new LineCountEngine(20)).render('nope')).rejects.toThrow(RenderError);
  });
});
