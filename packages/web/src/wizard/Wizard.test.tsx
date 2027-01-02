// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SetupStatus } from '../api.ts';
import { FakeServer } from '../test/fake-server.ts';
import { readResumeEstimate, robinVale, status } from '../test/fixtures.ts';
import { firstOpenStep, Wizard } from './Wizard.tsx';

let server: FakeServer;
beforeEach(() => {
  server = new FakeServer();
  vi.stubGlobal('fetch', server.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const GOOD = 'sk-ant-test-good0000000000000wxyz';

function fullServer() {
  let resume = structuredClone(robinVale);
  let profile: Record<string, unknown> = {
    contact: { name: 'Robin Vale', location: 'Hamilton, ON', links: [] },
    workAuthorization: { authorizedCountries: [], needsSponsorship: false },
    demographics: { mode: 'prefer_not_to_say', answers: {} },
    standardAnswers: [],
  };
  return server
    .on('POST /api/setup/key', (body) =>
      (body as { key: string }).key === GOOD
        ? { ok: true, status: status({ key: { set: true, masked: '••••wxyz' } }) }
        : {
            status: 400,
            body: { error: 'key_rejected', message: 'Anthropic says this key is not valid.' },
          },
    )
    .on('POST /api/resume', () => ({
      resumeId: 'res_1',
      format: 'pdf',
      text: 'Robin Vale\nData Analyst, Northwind Fabrication',
      estimateRequest: { action: { kind: 'read_resume' }, resumeText: 'Robin Vale', inputs: {} },
    }))
    .on('GET /api/models', () => ({ models: [], steps: [] }))
    .on('POST /api/estimates', () => readResumeEstimate)
    .on('POST /api/estimates/est_1/confirm', () => ({ id: 'est_1' }))
    .on('POST /api/runs', () => ({
      run: { id: 'run_1', status: 'pending', error: null, tool: 'read_resume' },
      steps: [],
    }))
    .on('GET /api/runs/run_1', () => ({
      run: { id: 'run_1', status: 'done', error: null, tool: 'read_resume' },
      steps: [],
    }))
    .on('GET /api/resume', () => resume)
    .on('POST /api/resume/edits', (body) => {
      const edit = body as { op: string; contact?: typeof resume.resume.contact };
      if (edit.op === 'set_contact' && edit.contact)
        resume = { ...resume, issues: [], resume: { ...resume.resume, contact: edit.contact } };
      return resume;
    })
    .on('GET /api/profile', () => profile)
    .on('PUT /api/profile', (body) => {
      profile = body as Record<string, unknown>;
      return profile;
    })
    .on('GET /api/preferences', () => ({
      titles: [],
      locations: [],
      workplaces: [],
      seniorities: [],
      skipCompanies: [],
      maxPostingAgeDays: 45,
    }))
    .on('PUT /api/preferences', (body) => body)
    .on('POST /api/setup/complete', () =>
      status({
        key: { set: true, masked: '••••wxyz' },
        resume: true,
        profile: true,
        preferences: true,
        completed: true,
      }),
    );
}

describe('firstOpenStep', () => {
  it('carries on from the first step that is not done', () => {
    expect(firstOpenStep(status())).toBe(0);
    expect(firstOpenStep(status({ key: { set: true, masked: '••••wxyz' } }))).toBe(1);
    expect(
      firstOpenStep(status({ key: { set: true, masked: 'x' }, resume: true, profile: true })),
    ).toBe(3);
  });
});

describe('Wizard', () => {
  it('goes from the key to "What do you want to do?", showing the estimate before the paid step', async () => {
    fullServer();
    const user = userEvent.setup();
    const onComplete = vi.fn<(s: SetupStatus) => void>();
    render(<Wizard status={status()} onComplete={onComplete} />);

    expect(screen.getByText(/never applies or emails without your click/)).toBeTruthy();

    // 1. Key: a wrong one is refused, a good one is saved.
    const keyBox = screen.getByPlaceholderText('sk-ant-…');
    await user.type(keyBox, 'sk-ant-wrong');
    await user.click(screen.getByRole('button', { name: 'Check and save' }));
    expect((await screen.findByRole('alert')).textContent).toContain('not valid');
    await user.clear(keyBox);
    await user.type(keyBox, GOOD);
    await user.click(screen.getByRole('button', { name: 'Check and save' }));

    // 2. Resume: upload, then the estimate, and only after Run does anything start.
    const file = new File(['%PDF'], 'robin-vale.pdf', { type: 'application/pdf' });
    await user.upload(await screen.findByLabelText(/Your master resume/), file);
    await user.click(await screen.findByRole('button', { name: 'Turn it into structured data' }));
    await screen.findByRole('dialog', { name: 'Cost estimate' });
    expect(server.paths('POST')).not.toContain('POST /api/runs');
    await user.click(screen.getByRole('button', { name: 'Run' }));

    // Check and fix: the missing email is flagged and can be added.
    expect(await screen.findByText('No email address was found.')).toBeTruthy();
    const email = screen.getByLabelText('Email');
    await user.type(email, 'robin.vale@example.com');
    await user.tab();
    await waitFor(() => expect(screen.queryByText('No email address was found.')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Looks right' }));

    // 3. Profile: name from the resume; email to add; demographics default to prefer not to say.
    const profileEmail = await screen.findByLabelText('Email');
    expect((screen.getByLabelText('Full name') as HTMLInputElement).value).toBe('Robin Vale');
    expect((screen.getByLabelText(/Always answer/) as HTMLInputElement).checked).toBe(true);
    await user.type(profileEmail, 'robin.vale@example.com');
    await user.type(screen.getByLabelText(/Countries you can work in/), 'Canada');
    await user.click(screen.getByRole('button', { name: 'Add an answer' }));
    await user.type(screen.getByLabelText('Question 1'), 'Willing to relocate?');
    await user.type(screen.getByLabelText('Answer 1'), 'Within Ontario.');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));

    // 4. Preferences.
    await user.type(await screen.findByLabelText(/Job titles/), 'Data Analyst, BI Analyst');
    await user.click(screen.getByLabelText('Hybrid'));
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));

    // 5. What do you want to do?
    expect(await screen.findByText('Find jobs for me')).toBeTruthy();
    expect(screen.getByText('Tailor for one job')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Finish setup' }));
    await waitFor(() =>
      expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ completed: true })),
    );

    // What reached the server, in order, and with what.
    const sent = (path: string) => server.calls.find((c) => `${c.method} ${c.path}` === path)?.body;
    expect(server.paths('POST').indexOf('POST /api/estimates/est_1/confirm')).toBeLessThan(
      server.paths('POST').indexOf('POST /api/runs'),
    );
    expect(sent('POST /api/runs')).toMatchObject({ tool: 'read_resume', estimateId: 'est_1' });
    expect(sent('PUT /api/profile')).toMatchObject({
      contact: { name: 'Robin Vale', email: 'robin.vale@example.com' },
      workAuthorization: { authorizedCountries: ['Canada'] },
      standardAnswers: [{ question: 'Willing to relocate?', answer: 'Within Ontario.' }],
    });
    expect(sent('PUT /api/preferences')).toMatchObject({
      titles: ['Data Analyst', 'BI Analyst'],
      workplaces: ['hybrid'],
    });
  });

  it('does not spend anything when the estimate is cancelled', async () => {
    fullServer();
    const user = userEvent.setup();
    render(
      <Wizard status={status({ key: { set: true, masked: '••••wxyz' } })} onComplete={vi.fn()} />,
    );
    await user.upload(
      await screen.findByLabelText(/Your master resume/),
      new File(['x'], 'cv.txt'),
    );
    await user.click(await screen.findByRole('button', { name: 'Turn it into structured data' }));
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(server.paths()).not.toContain('POST /api/runs');
    expect(server.paths()).not.toContain('POST /api/estimates/est_1/confirm');
  });

  it('keeps a key already in .env and shows only its last 4 characters', async () => {
    fullServer();
    render(
      <Wizard status={status({ key: { set: true, masked: '••••wxyz' } })} onComplete={vi.fn()} />,
    );
    await userEvent.click(screen.getByRole('button', { name: /1\. Key/ }));
    expect(screen.getByTestId('masked-key').textContent).toBe('••••wxyz');
  });
});
