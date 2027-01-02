import type {
  AssembledResume,
  Breakdown,
  Estimate,
  FabricationFlag,
  JobPosting,
  TailorOutput,
  JobPreferences,
  MasterResume,
  ModelId,
  Profile,
  ResumeEdit,
  ReviewIssue,
} from '@autoapply/core';

/** An answer from the local server that wasn't a success. `code` is the server's error name. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly reason: string | undefined;
  constructor(status: number, code: string, message: string, reason?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.reason = reason;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, headers: {} };
  if (body instanceof Blob) {
    init.body = body;
    init.headers = { 'content-type': 'application/octet-stream' };
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'content-type': 'application/json' };
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(
      0,
      'offline',
      "Can't reach the AutoApplyV2 server. Is `npm start` still running?",
    );
  }
  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const err = (data ?? {}) as { error?: string; message?: string; reason?: string };
    throw new ApiError(
      res.status,
      err.error ?? 'error',
      err.message ?? `The server answered ${res.status}.`,
      err.reason,
    );
  }
  return data as T;
}

export const get = <T>(path: string) => request<T>('GET', path);
export const post = <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {});
export const put = <T>(path: string, body: unknown) => request<T>('PUT', path, body);
export const del = <T>(path: string) => request<T>('DELETE', path);

// ---------------------------------------------------------------- shapes the server returns

export interface SetupStatus {
  key: { set: boolean; masked: string };
  resume: boolean;
  profile: boolean;
  preferences: boolean;
  completed: boolean;
}

/** What the estimator needs to price a task. The UI passes it through unchanged. */
export type EstimateRequest = { action: { kind: string } & Record<string, unknown> } & Record<
  string,
  unknown
>;

export interface StoredEstimate extends Estimate {
  id: string;
  inputHash: string;
  createdAt: string;
  confirmedAt: string | null;
}

export interface UploadResult {
  resumeId: string;
  format: string;
  text: string;
  estimateRequest: EstimateRequest;
}

export interface MasterResumeView {
  resumeId: string;
  fileName: string | null;
  resume: MasterResume;
  issues: ReviewIssue[];
}

export type RunStatus = 'pending' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled';

export interface RunView {
  run: { id: string; status: RunStatus; error: string | null; tool: string | null };
  steps: { id: string; name: string; status: string; error: string | null; output?: unknown }[];
}

export interface Settings {
  budget: { type: 'percent'; percent: number } | { type: 'fixed'; usd: number };
  currency: { code: string; ratePerUsd: number } | null;
  models: Partial<Record<string, ModelId>>;
  anthropicKey: string | null;
}

export interface ModelChoices {
  models: { id: ModelId; label: string }[];
  steps: { step: string; default: ModelId; current: ModelId }[];
}

export type ApplicationStatus = 'ready' | 'applied' | 'needs_you' | 'skipped' | 'emailed';
export type ApplyBlock = 'no_resume' | 'flags_open' | 'not_rendered' | 'not_ready' | null;

export interface ReviewCardData {
  application: {
    id: string;
    status: ApplicationStatus;
    relevance: number | null;
    openFlags: number;
    note: string | null;
    appliedAt: string | null;
    createdAt: string;
    runId: string | null;
  };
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
  formAnswers: { question: string; answer: string }[];
  applyBlockedBy: ApplyBlock;
}

export interface TrackerData {
  counts: Record<ApplicationStatus, number>;
  rows: {
    id: string;
    jobId: string;
    company: string;
    title: string;
    url: string;
    status: ApplicationStatus;
    relevance: number | null;
    appliedAt: string | null;
    updatedAt: string;
  }[];
}

// ---------------------------------------------------------------- calls

export const api = {
  setup: () => get<SetupStatus>('/api/setup'),
  saveKey: (key: string) => post<{ ok: true; status: SetupStatus }>('/api/setup/key', { key }),
  removeKey: () => del<SetupStatus>('/api/settings/key'),
  completeSetup: () => post<SetupStatus>('/api/setup/complete'),

  uploadResume: (file: File) =>
    request<UploadResult>('POST', `/api/resume?fileName=${encodeURIComponent(file.name)}`, file),
  resume: () => get<MasterResumeView>('/api/resume'),
  editResume: (edit: ResumeEdit) => post<MasterResumeView>('/api/resume/edits', edit),

  estimate: (req: EstimateRequest) => post<StoredEstimate>('/api/estimates', req),
  confirmEstimate: (id: string) =>
    post<unknown>(`/api/estimates/${encodeURIComponent(id)}/confirm`),
  startRun: (body: {
    tool: string;
    input?: Record<string, unknown>;
    estimateId: string;
    request: EstimateRequest;
  }) => post<RunView>('/api/runs', body),
  run: (id: string) => get<RunView>(`/api/runs/${encodeURIComponent(id)}`),
  cancelRun: (id: string) => post<RunView>(`/api/runs/${encodeURIComponent(id)}/cancel`),

  profile: () => get<Profile>('/api/profile'),
  saveProfile: (profile: unknown) => put<Profile>('/api/profile', profile),
  preferences: () => get<JobPreferences>('/api/preferences'),
  savePreferences: (prefs: unknown) => put<JobPreferences>('/api/preferences', prefs),

  settings: () => get<Settings>('/api/settings'),
  saveSetting: (key: 'budget' | 'currency' | 'models', value: unknown) =>
    put<unknown>(`/api/settings/${key}`, value),
  models: () => get<ModelChoices>('/api/models'),
  review: (runId?: string) =>
    get<ReviewCardData[]>(`/api/review${runId ? `?runId=${encodeURIComponent(runId)}` : ''}`),
  tracker: (status?: ApplicationStatus) =>
    get<TrackerData>(`/api/tracker${status ? `?status=${status}` : ''}`),
  skip: (id: string) => post<ReviewCardData>(`/api/applications/${encodeURIComponent(id)}/skip`),
  restore: (id: string) =>
    post<ReviewCardData>(`/api/applications/${encodeURIComponent(id)}/restore`),
  acceptFlag: (id: string, flagId: string) =>
    post<ReviewCardData>(
      `/api/applications/${encodeURIComponent(id)}/flags/${encodeURIComponent(flagId)}/accept`,
    ),
  editLine: (id: string, path: string, text: string | null) =>
    post<ReviewCardData>(`/api/applications/${encodeURIComponent(id)}/lines`, { path, text }),
  rerender: (id: string) =>
    post<ReviewCardData>(`/api/applications/${encodeURIComponent(id)}/render`),
  apply: (id: string) => post<unknown>(`/api/applications/${encodeURIComponent(id)}/apply`),
  fileUrl: (resumeId: string, format: 'pdf' | 'docx') =>
    `/api/tailored/${encodeURIComponent(resumeId)}/file?format=${format}`,
  jobs: () =>
    get<{ id: string; company: string; title: string; status: string }[]>('/api/jobs?status=open'),
  deleteAllData: () =>
    post<{ deleted: true; status: SetupStatus }>('/api/data/delete', { confirm: 'DELETE' }),
};

const FINISHED: RunStatus[] = ['done', 'failed', 'cancelled', 'paused'];

/**
 * Follows a run until it stops: live over server-sent events, falling back to
 * asking every 2 seconds if the stream drops. Returns a function that stops watching.
 */
export function watchRun(id: string, onUpdate: (view: RunView) => void): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let source: EventSource | undefined;

  const refresh = async () => {
    if (stopped) return;
    try {
      const view = await api.run(id);
      onUpdate(view);
      if (FINISHED.includes(view.run.status)) return stop();
    } catch {
      // A passing network blip: try again below.
    }
    if (!source) timer = setTimeout(() => void refresh(), 2000);
  };
  const stop = () => {
    stopped = true;
    source?.close();
    if (timer) clearTimeout(timer);
  };

  if (typeof EventSource === 'undefined') {
    void refresh();
    return stop;
  }
  source = new EventSource(`/api/runs/${encodeURIComponent(id)}/events`);
  source.addEventListener('snapshot', (e) => {
    const view = JSON.parse((e as MessageEvent<string>).data) as RunView;
    onUpdate(view);
    if (FINISHED.includes(view.run.status)) stop();
  });
  for (const type of ['run', 'step']) {
    source.addEventListener(type, () => void refresh());
  }
  source.onerror = () => {
    source?.close();
    source = undefined;
    if (!stopped) void refresh();
  };
  return stop;
}
