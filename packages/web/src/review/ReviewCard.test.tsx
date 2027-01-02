// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewCardData } from '../api.ts';
import { FakeServer } from '../test/fake-server.ts';
import { must, reviewCard } from '../test/fixtures.ts';
import { ReviewCard } from './ReviewCard.tsx';

let server: FakeServer;
beforeEach(() => {
  server = new FakeServer();
  vi.stubGlobal('fetch', server.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const clean = (card: ReviewCardData): ReviewCardData => {
  const tailored = must(card.tailored);
  return {
    ...card,
    application: { ...card.application, openFlags: 0 },
    tailored: { ...tailored, flags: tailored.flags.map((f) => ({ ...f, accepted: true })) },
  };
};

describe('ReviewCard', () => {
  it('shows the posting, the %, the breakdown, the resume, what changed, the gaps and the form drafts', () => {
    render(
      <ReviewCard
        card={reviewCard({
          formAnswers: [{ question: 'Why Northwind?', answer: 'Plant data work.' }],
        })}
      />,
    );
    const card = screen.getByRole('article', {
      name: 'Data Analyst, Plant Operations at Northwind Robotics',
    });
    expect(within(card).getByTestId('relevance').textContent).toBe('82%');
    expect(within(card).getByRole('table', { name: 'Relevance breakdown' }).textContent).toContain(
      'Must-haves40%90/100',
    );
    expect(
      within(card).getByRole('link', { name: 'Open the posting' }).getAttribute('href'),
    ).toContain('greenhouse.io');
    expect(within(card).getByText('Cut scrap 40% with a Power BI dashboard.')).toBeTruthy();
    expect(
      within(card).getByText('"40%" is not in your master resume.', { exact: false }),
    ).toBeTruthy();
    expect(
      within(card).getByRole('region', { name: 'What changed and why' }).textContent,
    ).toContain('(for: Power BI reporting)');
    expect(within(card).getByRole('region', { name: 'Gaps' }).textContent).toContain('Python');
    expect(within(card).getByRole('region', { name: 'Prepare for' }).textContent).toContain(
      'how you would learn it',
    );
    const drafts = within(card).getByRole('region', { name: 'Form drafts' });
    expect(drafts.textContent).toContain('Why Northwind?');
    expect(drafts.textContent).toContain('Draft');
  });

  it('blocks Apply while a line is flagged, and keeping the line as it is unblocks the next gate', async () => {
    const user = userEvent.setup();
    server.on(
      'POST /api/applications/app_1/flags/experience.0.bullets.0:number:40%/accept',
      () => ({
        ...clean(reviewCard()),
        applyBlockedBy: 'not_rendered',
      }),
    );
    render(<ReviewCard card={reviewCard()} />);
    const apply = screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    expect(screen.getByTestId('apply-blocked').textContent).toBe(
      'Accept or fix each flagged line first.',
    );

    await user.click(screen.getByRole('button', { name: /Keep as it is/ }));
    await waitFor(() =>
      expect(screen.getByTestId('apply-blocked').textContent).toBe(
        'Render the resume after your edits first.',
      ),
    );
    expect(screen.queryByRole('button', { name: /Keep as it is/ })).toBeNull();
  });

  it('edits and removes lines in Edit mode, then re-renders', async () => {
    const user = userEvent.setup();
    const edited = clean(reviewCard());
    server
      .on('POST /api/applications/app_1/lines', (body) => ({ ...edited, lastEdit: body }))
      .on('POST /api/applications/app_1/render', () => ({
        ...edited,
        applyBlockedBy: null,
        tailored: {
          ...must(edited.tailored),
          render: {
            fileName: 'Robin_Vale_NorthwindRobotics_DataAnalystPlantOperations.pdf',
            pages: 1,
            fits: true,
            dropped: [],
          },
        },
      }))
      .on('POST /api/applications/app_1/apply', () => ({
        status: 501,
        body: { error: 'not_built', message: 'Applying to the job board comes in a later update.' },
      }));
    render(<ReviewCard card={reviewCard()} />);

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const line = screen.getByRole('textbox', {
      name: 'Edit line: Cut scrap 40% with a Power BI dashboard.',
    });
    await user.clear(line);
    await user.type(line, 'Built a Power BI scrap dashboard used by 3 plants.');
    await user.tab();
    await user.click(
      await screen.findByRole('button', {
        name: 'Remove line: Wrote SQL for weekly downtime reports.',
      }),
    );
    const edits = server.calls
      .filter((c) => c.path === '/api/applications/app_1/lines')
      .map((c) => c.body);
    expect(edits).toEqual([
      {
        path: 'experience.0.bullets.0',
        text: 'Built a Power BI scrap dashboard used by 3 plants.',
      },
      { path: 'experience.0.bullets.1', text: null },
    ]);

    await user.click(screen.getByRole('button', { name: 'Re-render PDF and DOCX' }));
    const pdf = await screen.findByRole('link', {
      name: /Robin_Vale_NorthwindRobotics.*PDF, 1 page/,
    });
    expect(pdf.getAttribute('href')).toBe('/api/tailored/res_t1/file?format=pdf');

    const apply = screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement;
    expect(apply.disabled).toBe(false);
    await user.click(apply);
    expect((await screen.findByRole('status')).textContent).toBe(
      'Applying to the job board comes in a later update.',
    );
  });

  it('skips and brings back', async () => {
    const user = userEvent.setup();
    server
      .on('POST /api/applications/app_1/skip', () =>
        reviewCard({
          application: { ...reviewCard().application, status: 'skipped' },
          applyBlockedBy: 'not_ready',
        }),
      )
      .on('POST /api/applications/app_1/restore', () => reviewCard());
    const onChange = vi.fn();
    render(<ReviewCard card={reviewCard()} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await user.click(await screen.findByRole('button', { name: 'Back to review' }));
    expect(await screen.findByRole('button', { name: 'Skip' })).toBeTruthy();
    expect(onChange.mock.calls.map((c) => (c[0] as ReviewCardData).application.status)).toEqual([
      'skipped',
      'ready',
    ]);
  });
});
