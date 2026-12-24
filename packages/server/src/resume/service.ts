import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  applyResumeEdit,
  assignIds,
  extractedResumeSchema,
  masterResumeSchema,
  resumeEditSchema,
  reviewIssues,
  type MasterResume,
  type ResumeEdit,
  type ReviewIssue,
} from '@autoapply/core';
import type { Db } from '../db/client.ts';
import { createResume, getMasterResume, updateResume } from '../db/repos/jobs.ts';
import type { JsonObject } from '../db/schema.ts';
import type { EstimateRequest, EstimateService } from '../estimate/service.ts';
import { sha256 } from '../estimate/hash.ts';
import type { LlmGateway } from '../llm/gateway.ts';
import { loadPrompt } from '../prompts.ts';
import { MIME_TYPES, readResumeFile, type ResumeFormat } from './read.ts';

/** Uploads are kept under DATA_DIR/uploads. */
export const UPLOADS_DIR = 'uploads';

export class ResumeNotFoundError extends Error {
  constructor(what: 'upload' | 'extraction') {
    super(
      what === 'upload'
        ? 'Upload your master resume first.'
        : 'Your resume has not been read yet. Confirm the estimate to read it.',
    );
    this.name = 'ResumeNotFoundError';
  }
}

export interface UploadResult {
  resumeId: string;
  format: ResumeFormat;
  /** What was read from the file, for the user to compare with the original. */
  text: string;
  /** Pass this to the estimator, then to `extract` once the user confirms. */
  estimateRequest: EstimateRequest;
}

export interface MasterResumeView {
  resumeId: string;
  fileName: string | null;
  resume: MasterResume;
  issues: ReviewIssue[];
}

export interface ResumeServiceOptions {
  db: Db;
  gateway: LlmGateway;
  estimates: EstimateService;
  dataDir: string;
}

/** Wraps the file's text in a marked block, so the model reads it as content. */
export function extractionPrompt(text: string): string {
  return `Here is the resume to turn into structured data.\n\n<resume>\n${text}\n</resume>`;
}

/**
 * The master resume: upload, extraction into structured data with stable IDs,
 * and the review-and-fix API the setup wizard uses. HTTP routes over this come
 * with the Fastify server.
 */
export class ResumeService {
  private readonly db: Db;
  private readonly gateway: LlmGateway;
  private readonly estimates: EstimateService;
  private readonly dataDir: string;

  constructor(options: ResumeServiceOptions) {
    this.db = options.db;
    this.gateway = options.gateway;
    this.estimates = options.estimates;
    this.dataDir = options.dataDir;
  }

  /** Reads the file, keeps a copy under DATA_DIR/uploads and stores its text. Free. */
  async upload(fileName: string, bytes: Uint8Array): Promise<UploadResult> {
    const { format, text } = await readResumeFile(fileName, bytes);
    const stored = `${sha256(Buffer.from(bytes).toString('base64')).slice(0, 16)}.${format}`;
    const dir = resolve(this.dataDir, UPLOADS_DIR);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, stored), bytes, { mode: 0o600 });
    // One master resume: a new upload replaces the old one's file and text and
    // clears its structured data until the next extraction.
    const upload = {
      fileName,
      mimeType: MIME_TYPES[format],
      filePath: `${UPLOADS_DIR}/${stored}`,
      rawText: text,
    };
    const current = getMasterResume(this.db);
    const row = current
      ? updateResume(this.db, current.id, { ...upload, data: null })
      : createResume(this.db, { kind: 'master', ...upload });
    if (!row) throw new Error('The resume could not be saved');
    return { resumeId: row.id, format, text, estimateRequest: this.estimateRequest() };
  }

  /** The estimate request for reading the current upload. */
  estimateRequest(): EstimateRequest {
    const row = getMasterResume(this.db);
    if (!row?.rawText) throw new ResumeNotFoundError('upload');
    return {
      action: { kind: 'read_resume' },
      resumeText: row.rawText,
      inputs: { resumeId: row.id, textHash: sha256(row.rawText) },
    };
  }

  /**
   * Reads the upload into a MasterResume. Spends money, so it needs an estimate
   * the user confirmed for this exact upload.
   */
  async extract(estimateId: string, runId?: string): Promise<MasterResumeView> {
    const request = this.estimateRequest();
    this.estimates.requireConfirmed(estimateId, request);
    const row = getMasterResume(this.db);
    if (!row?.rawText) throw new ResumeNotFoundError('upload');

    const result = await this.gateway.structured({
      step: 'resume_extract',
      system: loadPrompt('resume_extract'),
      prompt: extractionPrompt(row.rawText),
      schema: extractedResumeSchema,
      budget: this.estimates.guardFor(estimateId, 'resume_extract'),
      ...(runId ? { runId } : {}),
    });
    const resume = assignIds(result.data);
    updateResume(this.db, row.id, { data: resume as unknown as JsonObject });
    return this.view();
  }

  /** The master resume with its open review issues. */
  get(): MasterResumeView {
    return this.view();
  }

  /** Applies one fix from the review screen. IDs of untouched bullets never change. */
  applyEdit(raw: unknown): MasterResumeView {
    const edit: ResumeEdit = resumeEditSchema.parse(raw);
    const { row, resume } = this.current();
    const next = applyResumeEdit(resume, edit);
    updateResume(this.db, row.id, { data: next as unknown as JsonObject });
    return this.view();
  }

  private current() {
    const row = getMasterResume(this.db);
    if (!row) throw new ResumeNotFoundError('upload');
    if (!row.data) throw new ResumeNotFoundError('extraction');
    return { row, resume: masterResumeSchema.parse(row.data) };
  }

  private view(): MasterResumeView {
    const { row, resume } = this.current();
    return {
      resumeId: row.id,
      fileName: row.fileName,
      resume,
      issues: reviewIssues(resume, row.rawText ?? undefined),
    };
  }
}
