import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allIds, type MasterResume } from '@autoapply/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../db/client.ts';
import { getMasterResume } from '../db/repos/jobs.ts';
import { ledger } from '../db/schema.ts';
import { memoryDb } from '../db/test/helpers.ts';
import { EstimateRequiredError, EstimateService } from '../estimate/service.ts';
import { FakeTokenCounter } from '../estimate/token-counter.ts';
import { FakeLlmClient } from '../llm/fake.ts';
import { LlmGateway } from '../llm/gateway.ts';
import { loadPrompt } from '../prompts.ts';
import { ResumeNotFoundError, ResumeService } from './service.ts';

function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('Expected a value');
  return value;
}

const fixtures = new URL('../../../../tests/fixtures/resumes/', import.meta.url);
const file = (name: string) => readFileSync(new URL(name, fixtures));
const modelReply = (name: string) =>
  JSON.parse(file(`${name}.extracted.json`).toString('utf8')) as Record<string, unknown>;

const RESUMES = [
  { file: 'robin-vale.pdf', name: 'robin-vale', person: 'Robin Vale' },
  { file: 'amara-okonjo.docx', name: 'amara-okonjo', person: 'Amara Okonjo' },
  { file: 'teodor-lindqvist.tex', name: 'teodor-lindqvist', person: 'Teodor Lindqvist' },
];

let h: DbHandle;
let dataDir: string;
let fake: FakeLlmClient;
let estimates: EstimateService;
let service: ResumeService;

beforeEach(() => {
  h = memoryDb();
  dataDir = mkdtempSync(join(tmpdir(), 'autoapply-resume-'));
  fake = new FakeLlmClient();
  estimates = new EstimateService({ db: h.db, counter: new FakeTokenCounter(() => 900) });
  const gateway = new LlmGateway({ client: fake, db: h.db, sleep: () => Promise.resolve() });
  service = new ResumeService({ db: h.db, gateway, estimates, dataDir });
});
afterEach(() => {
  h.close();
  rmSync(dataDir, { recursive: true, force: true });
});

/** Upload, estimate, confirm and extract, with `reply` as the model's answer. */
async function readResume(fileName: string, reply: unknown) {
  const upload = await service.upload(fileName, file(fileName));
  const estimate = await estimates.estimate(upload.estimateRequest);
  estimates.confirm(estimate.id);
  fake.enqueueJson(reply, { inputTokens: 1500, outputTokens: 700 });
  return { upload, estimate, view: await service.extract(estimate.id) };
}

describe.each(RESUMES)('master resume from $file', ({ file: fileName, name, person }) => {
  it('reads, extracts with stable IDs, and passes review', async () => {
    const { upload, estimate, view } = await readResume(fileName, modelReply(name));

    expect(upload.text.toLowerCase()).toContain(person.toLowerCase());
    expect(estimate.rows.map((r) => r.step)).toEqual(['resume_extract']);
    expect(view.resume.contact.name).toBe(person);
    expect(view.issues.filter((i) => i.kind === 'not_in_source')).toEqual([]);
    const ids = allIds(view.resume);
    expect(new Set(ids).size).toBe(ids.length);

    // The model saw the instructions from the prompt file and the resume in a marked block.
    const request = must(fake.requests[0]);
    expect(JSON.stringify(request.system)).toContain('Copy wording as written');
    expect(JSON.stringify(request.messages)).toContain('<resume>');
    expect(JSON.stringify(request.messages)).toContain(JSON.stringify(upload.text).slice(1, 60));

    // The upload is kept under DATA_DIR/uploads, readable by the owner only.
    const row = must(getMasterResume(h.db));
    expect(row.filePath).toMatch(/^uploads\/[0-9a-f]{16}\.(pdf|docx|tex)$/);
    const stored = join(dataDir, must(row.filePath));
    expect(existsSync(stored)).toBe(true);
    if (process.platform !== 'win32') expect(statSync(stored).mode & 0o777).toBe(0o600);

    // The call's cost went to the ledger.
    expect(h.db.select().from(ledger).all()).toHaveLength(1);
  });

  it('keeps every ID when the same file is uploaded again', async () => {
    const first = (await readResume(fileName, modelReply(name))).view;
    const second = (await readResume(fileName, modelReply(name))).view;
    expect(allIds(second.resume)).toEqual(allIds(first.resume));
    expect(second.resumeId).toBe(first.resumeId);
  });
});

describe('extraction safeguards', () => {
  it('does nothing without a confirmed estimate for this upload', async () => {
    const upload = await service.upload('robin-vale.pdf', file('robin-vale.pdf'));
    const estimate = await estimates.estimate(upload.estimateRequest);
    await expect(service.extract(estimate.id)).rejects.toThrow(EstimateRequiredError);

    estimates.confirm(estimate.id);
    await service.upload('amara-okonjo.docx', file('amara-okonjo.docx'));
    await expect(service.extract(estimate.id)).rejects.toThrow(/changed/);
    expect(fake.callCount).toBe(0);
  });

  it('flags a bullet the model made up', async () => {
    const reply = modelReply('robin-vale') as { experience: { bullets: string[] }[] };
    must(reply.experience[0]).bullets.push('Saved the company $4M by leading a global ERP rollout');
    const { view } = await readResume('robin-vale.pdf', reply);
    const flagged = view.issues.filter((i) => i.kind === 'not_in_source');
    expect(flagged).toHaveLength(1);
    const bullet = must(must(view.resume.experience[0]).bullets.at(-1));
    expect(flagged[0]?.targetId).toBe(bullet.id);

    // The user deletes it on the review screen and the flag goes away.
    const fixed = service.applyEdit({ op: 'delete_bullet', bulletId: bullet.id });
    expect(fixed.issues.filter((i) => i.kind === 'not_in_source')).toEqual([]);
  });

  it('repairs a reply that does not match the schema', async () => {
    const upload = await service.upload('amara-okonjo.docx', file('amara-okonjo.docx'));
    const estimate = await estimates.estimate(upload.estimateRequest);
    estimates.confirm(estimate.id);
    fake.enqueueJson({ contact: { email: 'amara.okonjo@example.test' } });
    fake.enqueueJson(modelReply('amara-okonjo'));
    const view = await service.extract(estimate.id);
    expect(view.resume.contact.name).toBe('Amara Okonjo');
    expect(fake.callCount).toBe(2);
  });

  it('asks for an upload before anything else', () => {
    expect(() => service.get()).toThrow(ResumeNotFoundError);
    expect(() => service.estimateRequest()).toThrow(/Upload/);
  });

  it('clears the old structured resume when a different file is uploaded', async () => {
    await readResume('robin-vale.pdf', modelReply('robin-vale'));
    await service.upload('teodor-lindqvist.tex', file('teodor-lindqvist.tex'));
    expect(() => service.get()).toThrow(/not been read yet/);
  });
});

describe('review and fix', () => {
  it('applies fixes, keeps IDs, and rejects bad edits', async () => {
    const { view } = await readResume('teodor-lindqvist.tex', modelReply('teodor-lindqvist'));
    const intern = must(view.resume.experience[1]);
    const bulletId = must(intern.bullets[0]).id;

    service.applyEdit({
      op: 'update_entry',
      entryId: intern.id,
      fields: { end: 'Autumn 2020', location: 'Gothenburg, Sweden' },
    });
    const next = service.applyEdit({
      op: 'edit_bullet',
      bulletId,
      text: 'Built a Minitab capability study for 3 sealing machines (Cpk 0.9 to 1.4)',
    });
    const saved: MasterResume = service.get().resume;
    expect(saved.experience[1]).toMatchObject({ id: intern.id, end: 'Autumn 2020' });
    expect(saved.experience[1]?.bullets[0]?.id).toBe(bulletId);
    expect(next.resume).toEqual(saved);

    expect(() => service.applyEdit({ op: 'delete_bullet', bulletId: 'b_nope' })).toThrow();
    expect(() => service.applyEdit({ op: 'rename_everything' })).toThrow();
    expect(service.get().resume).toEqual(saved);
  });

  it('reads the prompt from its Markdown file', () => {
    expect(loadPrompt('resume_extract')).toMatch(/^You turn a resume into structured data/);
  });
});
