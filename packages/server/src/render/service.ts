import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  assembleTailored,
  fitToPages,
  masterResumeSchema,
  renderResumeHtml,
  resumeFileName,
  type AssembledResume,
} from '@autoapply/core';
import type { Db } from '../db/client.ts';
import { getJob, getMasterResume, getResume, updateResume } from '../db/repos/jobs.ts';
import type { JsonObject } from '../db/schema.ts';
import { tailoredRecordSchema, type TailoredRecord } from '../tailor/service.ts';
import { renderDocx } from './docx.ts';
import type { PdfEngine } from './pdf.ts';

/** Rendered files live under DATA_DIR/renders/<resume id>/. */
export const RENDERS_DIR = 'renders';

export class RenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RenderError';
  }
}

export type RenderResult = NonNullable<TailoredRecord['render']> & {
  /** The resume as rendered, after the fit. */
  resume: AssembledResume;
};

/**
 * Renders a tailored resume to PDF and DOCX. One page by default: while it runs
 * over, the lowest-weighted bullet is dropped, with no model call. Files are
 * named First_Last_Company_Role and written with owner-only permissions.
 */
export class RenderService {
  private readonly db: Db;
  private readonly dataDir: string;
  private readonly engine: PdfEngine;
  private readonly maxPages: number;
  private readonly now: () => Date;

  constructor(options: {
    db: Db;
    dataDir: string;
    engine: PdfEngine;
    maxPages?: number;
    now?: () => Date;
  }) {
    this.db = options.db;
    this.dataDir = options.dataDir;
    this.engine = options.engine;
    this.maxPages = options.maxPages ?? 1;
    this.now = options.now ?? (() => new Date());
  }

  async render(tailoredResumeId: string): Promise<RenderResult> {
    const row = getResume(this.db, tailoredResumeId);
    if (!row || row.kind !== 'tailored' || !row.jobId) {
      throw new RenderError(`No tailored resume ${tailoredResumeId}.`);
    }
    const record = tailoredRecordSchema.parse(row.data);
    const masterRow = getMasterResume(this.db);
    if (!masterRow?.data) throw new RenderError('The master resume is missing.');
    const master = masterResumeSchema.parse(masterRow.data);
    const job = getJob(this.db, row.jobId);
    if (!job) throw new RenderError('The job for this resume is gone.');

    const fit = await fitToPages(
      assembleTailored(record.resume, master),
      (r) => this.engine.pageCount(renderResumeHtml(r)),
      this.maxPages,
    );
    const pdf = await this.engine.pdf(renderResumeHtml(fit.resume));
    const docx = await renderDocx(fit.resume);

    const base = resumeFileName(master.contact.name, job.company, job.title, 'pdf').replace(
      /\.pdf$/,
      '',
    );
    const dir = join(RENDERS_DIR, row.id);
    mkdirSync(resolve(this.dataDir, dir), { recursive: true });
    const pdfPath = join(dir, `${base}.pdf`);
    const docxPath = join(dir, `${base}.docx`);
    writeFileSync(resolve(this.dataDir, pdfPath), pdf, { mode: 0o600 });
    writeFileSync(resolve(this.dataDir, docxPath), docx, { mode: 0o600 });

    const render = {
      fileName: `${base}.pdf`,
      pdfPath,
      docxPath,
      pages: fit.pages,
      fits: fit.fits,
      dropped: fit.dropped,
      renderedAt: this.now().toISOString(),
    };
    updateResume(this.db, row.id, {
      data: { ...record, render } as unknown as JsonObject,
      filePath: pdfPath,
      fileName: render.fileName,
      mimeType: 'application/pdf',
    });
    return { ...render, resume: fit.resume };
  }
}
