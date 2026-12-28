import {
  assembleTailored,
  checkTailored,
  editTailoredLine,
  jobPostingSchema,
  keywords as postingKeywords,
  masterResumeSchema,
  openFlags,
  recheck,
  resumeToText,
  tailorOutputSchema,
  type AssembledResume,
  type FabricationFlag,
  type JobPosting,
  type MasterResume,
  type TailorOutput,
  type TailoredResume,
} from '@autoapply/core';
import { z } from 'zod';
import type { Db } from '../db/client.ts';
import {
  createResume,
  getJob,
  getMasterResume,
  getResume,
  updateResume,
  type JobRow,
  type ResumeRow,
} from '../db/repos/jobs.ts';
import type { JsonObject } from '../db/schema.ts';
import type { EstimateRequest, EstimateService } from '../estimate/service.ts';
import type { LlmGateway } from '../llm/gateway.ts';
import { loadPrompt } from '../prompts.ts';

/** What a tailored resume row holds in its `data` column. */
export const tailoredRecordSchema = tailorOutputSchema.extend({
  flags: z.array(
    z.object({
      id: z.string(),
      path: z.string(),
      kind: z.string(),
      value: z.string(),
      message: z.string(),
      accepted: z.boolean().optional(),
    }),
  ),
  /** Terms the check watches for: the model's keywords and the posting's own. */
  watchTerms: z.array(z.string()),
  /** The last render, cleared by any edit so a stale file is never sent. */
  render: z
    .object({
      fileName: z.string(),
      pdfPath: z.string(),
      docxPath: z.string(),
      pages: z.number(),
      fits: z.boolean(),
      dropped: z.array(z.string()),
      renderedAt: z.string(),
    })
    .optional(),
});
export type TailoredRecord = z.infer<typeof tailoredRecordSchema>;

export interface TailoredView {
  resumeId: string;
  jobId: string;
  output: TailorOutput;
  assembled: AssembledResume;
  flags: FabricationFlag[];
  /** False while any flag is open: Apply stays blocked. */
  canApply: boolean;
}

export class TailorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TailorError';
  }
}

/** Instructions plus the master resume with IDs: the prefix every job's call shares, cached. */
export function tailorSystemPrompt(master: MasterResume): string {
  return `${loadPrompt('tailor')}\n\n<resume>\n${resumeToText(master, { ids: true })}\n</resume>`;
}

export function tailorPrompt(posting: JobPosting): string {
  const fields = {
    title: posting.title,
    company: posting.company,
    seniority: posting.seniority,
    mustHave: posting.mustHave,
    niceToHave: posting.niceToHave,
  };
  return `Tailor the resume for this job.\n\n<posting>\n${JSON.stringify(fields, null, 2)}\n\n${posting.description}\n</posting>`;
}

/** Skill-like terms to watch: the model's keywords plus the posting's requirement words. */
export function watchTerms(output: TailorOutput, posting: JobPosting): string[] {
  const fromPosting = [...posting.mustHave, ...posting.niceToHave].flatMap(postingKeywords);
  return [...new Set([...output.keywords.map((k) => k.term), ...fromPosting])];
}

/**
 * Tailoring: one Sonnet call per job with the master resume as a cached prefix,
 * then the fabrication check. The result is stored as a tailored resume tied to
 * the job and the master, with its flags; any open flag blocks Apply.
 */
export class TailorService {
  private readonly db: Db;
  private readonly gateway: LlmGateway;
  private readonly estimates: EstimateService;

  constructor(options: { db: Db; gateway: LlmGateway; estimates: EstimateService }) {
    this.db = options.db;
    this.gateway = options.gateway;
    this.estimates = options.estimates;
  }

  async tailor(
    jobId: string,
    options: { estimateId: string; request: EstimateRequest; runId?: string },
  ): Promise<TailoredView> {
    this.estimates.requireConfirmed(options.estimateId, options.request);
    const job = this.job(jobId);
    const posting = jobPostingSchema.parse(job.posting);
    const { row: masterRow, resume: master } = this.master();

    const result = await this.gateway.structured({
      step: 'tailor',
      system: tailorSystemPrompt(master),
      prompt: tailorPrompt(posting),
      schema: tailorOutputSchema,
      budget: this.estimates.guardFor(options.estimateId, 'tailor'),
      ...(options.runId ? { runId: options.runId } : {}),
    });
    const terms = watchTerms(result.data, posting);
    const record: TailoredRecord = {
      ...result.data,
      flags: checkTailored(result.data.resume, master, terms),
      watchTerms: terms,
    };
    const row = createResume(this.db, {
      kind: 'tailored',
      jobId: job.id,
      sourceId: masterRow.id,
      data: record as unknown as JsonObject,
    });
    return this.view(row, master);
  }

  get(resumeId: string): TailoredView {
    return this.view(this.tailoredRow(resumeId), this.master().resume);
  }

  /** The user keeps a flagged line as it is. */
  acceptFlag(resumeId: string, flagId: string): TailoredView {
    const row = this.tailoredRow(resumeId);
    const record = tailoredRecordSchema.parse(row.data);
    if (!record.flags.some((f) => f.id === flagId)) throw new TailorError(`No flag ${flagId}.`);
    record.flags = record.flags.map((f) => (f.id === flagId ? { ...f, accepted: true } : f));
    return this.save(row, record);
  }

  /** The user edits or removes a line; the check runs again. */
  editLine(resumeId: string, path: string, text: string | null): TailoredView {
    const row = this.tailoredRow(resumeId);
    const record = tailoredRecordSchema.parse(row.data);
    const master = this.master().resume;
    const resume: TailoredResume = editTailoredLine(record.resume, path, text);
    record.resume = resume;
    delete record.render;
    record.flags = recheck(resume, master, record.flags as FabricationFlag[], record.watchTerms);
    return this.save(row, record, master);
  }

  private save(row: ResumeRow, record: TailoredRecord, master = this.master().resume) {
    const updated = updateResume(this.db, row.id, { data: record as unknown as JsonObject });
    return this.view(updated ?? row, master);
  }

  private view(row: ResumeRow, master: MasterResume): TailoredView {
    const record = tailoredRecordSchema.parse(row.data);
    const flags = record.flags as FabricationFlag[];
    const output: TailorOutput = tailorOutputSchema.parse(record);
    return {
      resumeId: row.id,
      jobId: row.jobId ?? '',
      output,
      assembled: assembleTailored(record.resume, master),
      flags,
      canApply: openFlags(flags).length === 0,
    };
  }

  private job(id: string): JobRow {
    const job = getJob(this.db, id);
    if (!job) throw new TailorError(`No job ${id}.`);
    if (job.status !== 'open')
      throw new TailorError(`${job.title} at ${job.company} is ${job.status}.`);
    return job;
  }

  private master(): { row: ResumeRow; resume: MasterResume } {
    const row = getMasterResume(this.db);
    if (!row?.data) throw new TailorError('Upload and check your master resume first.');
    return { row, resume: masterResumeSchema.parse(row.data) };
  }

  private tailoredRow(id: string): ResumeRow {
    const row = getResume(this.db, id);
    if (!row || row.kind !== 'tailored') throw new TailorError(`No tailored resume ${id}.`);
    return row;
  }
}
