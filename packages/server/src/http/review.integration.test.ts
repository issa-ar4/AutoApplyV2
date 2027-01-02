import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ReviewCard, TrackerRow } from '../review/service.ts';
import { harness, json, storeJob, type Harness } from './test/harness.ts';

type Tracker = { counts: Record<string, number>; rows: TrackerRow[] };
const as = <T>(body: unknown) => body as T;

let t: Harness;
beforeEach(async () => {
  t = await harness();
});
afterEach(() => t.close());

/** A tailored card for the Northwind job, the way a pipeline leaves it. */
async function tailoredCard() {
  await t.readResume();
  const job = storeJob(t.h);
  const request = { action: { kind: 'tailor_one' }, inputs: { jobId: job.id } };
  // The made-up-metric fixture claims a number the master resume doesn't have: two flags.
  t.fake.enqueueJson(json('tailor/made-up-metric.output.json'));
  const run = await t.api('POST', '/api/runs', {
    tool: 'tailor_one',
    input: { jobId: job.id },
    estimateId: await t.confirmed(request),
    request,
  });
  const view = await t.waitForRun((run.body.run as { id: string }).id);
  const { resumeId } = view.steps[0]?.output as { resumeId: string };
  // Step 13's pipeline does these two; here they're called directly.
  t.services.review.recordScore(job.id, {
    relevance: 82,
    breakdown: [
      {
        part: 'mustHave',
        weight: 40,
        score: 90,
        evidence: 'SQL and Power BI both required and present.',
      },
    ],
  });
  const app = t.services.review.attachTailored(job.id, resumeId);
  return { job, resumeId, id: app.id };
}

describe('review cards', () => {
  it('shows the posting, the %, the breakdown, the tailored resume, the change log and the gaps', async () => {
    const { job, resumeId } = await tailoredCard();
    const cards = as<ReviewCard[]>((await t.api('GET', '/api/review')).body);
    expect(cards).toHaveLength(1);
    const card = cards[0];
    if (!card?.tailored) throw new Error('Expected a tailored card');
    expect(card.job).toMatchObject({
      id: job.id,
      company: 'Northwind Robotics',
      title: 'Data Analyst, Plant Operations',
    });
    expect(card.application).toMatchObject({ status: 'ready', relevance: 82, openFlags: 2 });
    expect(card.breakdown[0]).toMatchObject({
      part: 'mustHave',
      evidence: expect.stringContaining('Power BI'),
    });
    expect(card.tailored.resumeId).toBe(resumeId);
    expect(card.tailored.resume.contact.name).toBe('Robin Vale');
    expect(card.tailored.changeLog.length).toBeGreaterThan(0);
    expect(card.tailored.gaps).toHaveProperty('missing');
    expect(card.tailored.render).toMatchObject({ fileName: expect.stringMatching(/^Robin_Vale_/) });
    expect(card.formAnswers).toEqual([]);
    expect(card.applyBlockedBy).toBe('flags_open');
  });

  it('keeps Apply blocked until every flag is accepted or fixed and the edit is re-rendered', async () => {
    const { id } = await tailoredCard();
    const blocked = await t.api('POST', `/api/applications/${id}/apply`);
    expect(blocked).toMatchObject({ status: 409, body: { error: 'flags_open' } });

    let card = as<ReviewCard>((await t.api('GET', `/api/applications/${id}`)).body);
    const [first, second] = card.tailored?.flags ?? [];
    card = (
      await t.api(
        'POST',
        `/api/applications/${id}/flags/${encodeURIComponent(first?.id ?? '')}/accept`,
      )
    ).body as unknown as ReviewCard;
    expect(card.application.openFlags).toBe(1);
    // Accepting keeps the render; editing a line clears it.
    card = (
      await t.api('POST', `/api/applications/${id}/lines`, { path: second?.path, text: null })
    ).body as unknown as ReviewCard;
    expect(card.application.openFlags).toBe(0);
    expect(card.tailored?.render).toBeNull();
    expect(card.applyBlockedBy).toBe('not_rendered');
    expect((await t.api('POST', `/api/applications/${id}/apply`)).body).toMatchObject({
      error: 'not_rendered',
    });

    card = as<ReviewCard>((await t.api('POST', `/api/applications/${id}/render`)).body);
    expect(card.applyBlockedBy).toBeNull();
    // Submitting isn't built yet, so a clean card is refused plainly rather than pretending.
    expect(await t.api('POST', `/api/applications/${id}/apply`)).toMatchObject({
      status: 501,
      body: { error: 'not_built' },
    });
  });

  it('skips a card, lists it in the tracker, and brings it back', async () => {
    const { id } = await tailoredCard();
    const skipped = await t.api('POST', `/api/applications/${id}/skip`);
    expect(skipped.body).toMatchObject({
      application: { status: 'skipped' },
      applyBlockedBy: 'not_ready',
    });
    expect((await t.api('GET', '/api/review')).body).toEqual([]);

    const tracker = as<Tracker>((await t.api('GET', '/api/tracker')).body);
    expect(tracker.counts).toMatchObject({ ready: 0, skipped: 1, applied: 0 });
    expect(tracker.rows[0]).toMatchObject({
      id,
      company: 'Northwind Robotics',
      status: 'skipped',
      relevance: 82,
    });
    expect(as<Tracker>((await t.api('GET', '/api/tracker?status=ready')).body).rows).toEqual([]);

    expect((await t.api('POST', `/api/applications/${id}/restore`)).body).toMatchObject({
      application: { status: 'ready' },
    });
    expect((await t.api('POST', `/api/applications/${id}/restore`)).status).toBe(409);
    expect((await t.api('GET', '/api/applications/nope')).status).toBe(404);
  });

  it('refuses a resume tailored for another job', async () => {
    const { resumeId } = await tailoredCard();
    const other = storeJob(t.h, 'Operations Analyst', 'https://jobs.lever.co/globex/ops-1');
    expect(() => t.services.review.attachTailored(other.id, resumeId)).toThrow('another job');
  });
});
