import {
  jobPostingSchema,
  type AssembledResume,
  type Breakdown,
  type FabricationFlag,
  type JobPosting,
  type TailorOutput,
} from '@autoapply/core';
import type { Db } from '../db/client.ts';
import {
  countByStatus,
  getApplication,
  getOrCreateApplication,
  listApplications,
  setApplicationStatus,
  updateApplication,
  type ApplicationRow,
  type ApplicationStatus,
} from '../db/repos/applications.ts';
import { getJob, getResume } from '../db/repos/jobs.ts';
import type { Json } from '../db/schema.ts';
import type { RenderService } from '../render/service.ts';
import { tailoredRecordSchema, type TailorService, type TailoredView } from '../tailor/service.ts';

export class ReviewError extends Error {
  readonly statusCode: number;
  readonly code: string;
  constructor(code: string, message: string, statusCode = 409) {
    super(message);
    this.name = 'ReviewError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

/** Why Apply is blocked, in the order the user would fix them. Null when it isn't. */
export type ApplyBlock = 'no_resume' | 'flags_open' | 'not_rendered' | 'not_ready' | null;

export interface ReviewCard {
  application: Pick<
    ApplicationRow,
    'id' | 'status' | 'relevance' | 'openFlags' | 'note' | 'appliedAt' | 'createdAt' | 'runId'
  >;
  job: { id: string; url: string; company: string; title: string; posting: JobPosting };
  breakdown: Breakdown[];
  tailored: {
    resumeId: string;
    resume: AssembledResume;
    flags: FabricationFlag[];
    changeLog: TailorOutput['changeLog'];
    gaps: TailorOutput['gaps'];
    prepare: TailorOutput['prepare'];
    strategy: string;
    render: { fileName: string; pages: number; fits: boolean; dropped: string[] } | null;
  } | null;
  /** Drafts of the form's own questions, filled in when applying is built. Always drafts until approved. */
  formAnswers: Json[];
  applyBlockedBy: ApplyBlock;
}

export interface TrackerRow {
  id: string;
  jobId: string;
  company: string;
  title: string;
  url: string;
  status: ApplicationStatus;
  relevance: number | null;
  appliedAt: Date | null;
  updatedAt: Date;
}

const APPLY_BLOCK_MESSAGES: Record<Exclude<ApplyBlock, null>, string> = {
  no_resume: 'Tailor a resume for this job first.',
  flags_open: 'Accept or fix each flagged line first.',
  not_rendered: 'Render the resume first.',
  not_ready: 'This application has already moved on.',
};

/**
 * The review screen and tracker. One card per job: the posting, the relevance %
 * and its breakdown, the tailored resume (editable), what changed and why, the
 * gaps, and form drafts. Apply, Skip and Edit act on it.
 */
export class ReviewService {
  private readonly db: Db;
  private readonly tailor: TailorService;
  private readonly render: RenderService;

  constructor(options: { db: Db; tailor: TailorService; render: RenderService }) {
    this.db = options.db;
    this.tailor = options.tailor;
    this.render = options.render;
  }

  /** Creates or updates the card for a ranked job. Pipelines call this after ranking. */
  recordScore(
    jobId: string,
    score: { relevance: number; breakdown: Breakdown[] },
    runId?: string,
  ): ApplicationRow {
    const row = getOrCreateApplication(this.db, { jobId, ...(runId ? { runId } : {}) });
    return must(
      updateApplication(this.db, row.id, {
        relevance: score.relevance,
        score: { breakdown: score.breakdown as unknown as Json },
      }),
    );
  }

  /** Puts a tailored resume on the job's card, with its change log, gaps and open flags. */
  attachTailored(jobId: string, resumeId: string, runId?: string): ApplicationRow {
    const view = this.tailor.get(resumeId);
    if (view.jobId !== jobId)
      throw new ReviewError('mismatch', 'That resume was tailored for another job.', 400);
    const row = getOrCreateApplication(this.db, { jobId, ...(runId ? { runId } : {}) });
    return this.sync(row.id, view);
  }

  cards(filter: { status?: ApplicationStatus; runId?: string } = {}): ReviewCard[] {
    return listApplications(this.db, {
      status: filter.status ?? 'ready',
      ...(filter.runId ? { runId: filter.runId } : {}),
    }).map(({ application }) => this.card(application.id));
  }

  card(id: string): ReviewCard {
    const app = this.app(id);
    const job = getJob(this.db, app.jobId);
    if (!job) throw new ReviewError('not_found', 'The job for this card is gone.', 404);
    const tailored = app.resumeId ? this.tailoredView(app.resumeId) : null;
    const record = app.resumeId
      ? tailoredRecordSchema.safeParse(getResume(this.db, app.resumeId)?.data)
      : null;
    const render = record?.success ? record.data.render : undefined;
    const breakdown = (app.score as { breakdown?: Breakdown[] } | null)?.breakdown ?? [];
    return {
      application: {
        id: app.id,
        status: app.status,
        relevance: app.relevance,
        openFlags: app.openFlags,
        note: app.note,
        appliedAt: app.appliedAt,
        createdAt: app.createdAt,
        runId: app.runId,
      },
      job: {
        id: job.id,
        url: job.url,
        company: job.company,
        title: job.title,
        posting: jobPostingSchema.parse(job.posting),
      },
      breakdown,
      tailored: tailored
        ? {
            resumeId: tailored.resumeId,
            resume: tailored.assembled,
            flags: tailored.flags,
            changeLog: tailored.output.changeLog,
            gaps: tailored.output.gaps,
            prepare: tailored.output.prepare,
            strategy: tailored.output.strategy,
            render: render
              ? {
                  fileName: render.fileName,
                  pages: render.pages,
                  fits: render.fits,
                  dropped: render.dropped,
                }
              : null,
          }
        : null,
      formAnswers: app.formAnswers ?? [],
      applyBlockedBy: this.blockOf(app, tailored, Boolean(render)),
    };
  }

  /** Skip: the card leaves the review queue; the tracker still lists it. */
  skip(id: string): ReviewCard {
    const app = this.app(id);
    if (app.status === 'applied' || app.status === 'emailed') {
      throw new ReviewError('not_ready', "It's already applied to, so it can't be skipped.");
    }
    setApplicationStatus(this.db, id, 'skipped');
    return this.card(id);
  }

  /** Back to the review queue after a skip. */
  restore(id: string): ReviewCard {
    const app = this.app(id);
    if (app.status !== 'skipped')
      throw new ReviewError('not_ready', 'Only a skipped card can go back to review.');
    setApplicationStatus(this.db, id, 'ready');
    return this.card(id);
  }

  acceptFlag(id: string, flagId: string): ReviewCard {
    const view = this.tailor.acceptFlag(this.resumeIdOf(id), flagId);
    this.sync(id, view);
    return this.card(id);
  }

  /** Edit: replace or remove one line. The check runs again and the old render is cleared. */
  editLine(id: string, path: string, text: string | null): ReviewCard {
    const view = this.tailor.editLine(this.resumeIdOf(id), path, text);
    this.sync(id, view);
    return this.card(id);
  }

  async rerender(id: string): Promise<ReviewCard> {
    await this.render.render(this.resumeIdOf(id));
    return this.card(id);
  }

  /** What would stop Apply right now; the caller refuses with its message. */
  applyCheck(
    id: string,
  ): { ok: true } | { ok: false; block: Exclude<ApplyBlock, null>; message: string } {
    const block = this.card(id).applyBlockedBy;
    return block ? { ok: false, block, message: APPLY_BLOCK_MESSAGES[block] } : { ok: true };
  }

  tracker(filter: { status?: ApplicationStatus } = {}): {
    counts: Record<ApplicationStatus, number>;
    rows: TrackerRow[];
  } {
    return {
      counts: countByStatus(this.db),
      rows: listApplications(this.db, filter).map(({ application: a, job }) => ({
        id: a.id,
        jobId: job.id,
        company: job.company,
        title: job.title,
        url: job.url,
        status: a.status,
        relevance: a.relevance,
        appliedAt: a.appliedAt,
        updatedAt: a.updatedAt,
      })),
    };
  }

  private blockOf(
    app: ApplicationRow,
    tailored: TailoredView | null,
    rendered: boolean,
  ): ApplyBlock {
    if (app.status !== 'ready' && app.status !== 'needs_you') return 'not_ready';
    if (!tailored) return 'no_resume';
    if (!tailored.canApply) return 'flags_open';
    if (!rendered) return 'not_rendered';
    return null;
  }

  private sync(id: string, view: TailoredView): ApplicationRow {
    return must(
      updateApplication(this.db, id, {
        resumeId: view.resumeId,
        changeLog: view.output.changeLog as unknown as Json[],
        // The gaps to prepare for; the full gap analysis stays with the tailored resume.
        gaps: view.output.prepare as unknown as Json[],
        openFlags: view.flags.filter((f) => !f.accepted).length,
      }),
    );
  }

  private tailoredView(resumeId: string): TailoredView | null {
    try {
      return this.tailor.get(resumeId);
    } catch {
      return null;
    }
  }

  private app(id: string): ApplicationRow {
    const app = getApplication(this.db, id);
    if (!app) throw new ReviewError('not_found', 'No such application.', 404);
    return app;
  }

  private resumeIdOf(id: string): string {
    const resumeId = this.app(id).resumeId;
    if (!resumeId) throw new ReviewError('no_resume', APPLY_BLOCK_MESSAGES.no_resume, 400);
    return resumeId;
  }
}

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new ReviewError('not_found', 'No such application.', 404);
  return value;
}
