// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelChoices, StoredEstimate } from '../api.ts';
import { must, readResumeEstimate } from '../test/fixtures.ts';
import { EstimateDialog } from './EstimateDialog.tsx';

afterEach(cleanup);

const choices: ModelChoices = {
  models: [
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  ],
  steps: [
    { step: 'resume_extract', default: 'claude-haiku-5-5', current: 'claude-haiku-5-5' },
    { step: 'tailor', default: 'claude-sonnet-5-5', current: 'claude-sonnet-5-5' },
  ],
};

describe('EstimateDialog', () => {
  it('shows one row per step, the totals in USD and the second currency, and the assumptions', () => {
    render(<EstimateDialog estimate={readResumeEstimate} onRun={vi.fn()} onCancel={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Cost estimate' });
    const row = within(dialog).getByRole('row', { name: /Read your resume/ });
    expect(row.textContent).toContain('claude-haiku-5-5');
    expect(row.textContent).toContain('2,400');
    expect(row.textContent).toContain('1,800–2,700');
    expect(row.textContent).toContain('$0.0011–$0.0016');
    expect(screen.getByTestId('estimate-total').textContent).toBe('Total: $0.0011–$0.0016 USD');
    expect(screen.getByTestId('estimate-second').textContent).toBe('About 0.00–0.01 CAD');
    expect(dialog.textContent).toContain('Reply lengths use starting guesses');
    // No web searches or Apollo in this task, so those columns stay out.
    expect(within(dialog).queryByRole('columnheader', { name: 'Apollo credits' })).toBeNull();
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
  });

  it('calls Run and Cancel', async () => {
    const onRun = vi.fn();
    const onCancel = vi.fn();
    render(<EstimateDialog estimate={readResumeEstimate} onRun={onRun} onCancel={onCancel} />);
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onRun).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('lets the user change the model of the steps in this estimate', async () => {
    const onChangeModels = vi.fn();
    render(
      <EstimateDialog
        estimate={readResumeEstimate}
        onRun={vi.fn()}
        onCancel={vi.fn()}
        modelChoices={choices}
        onChangeModels={onChangeModels}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Change models' }));
    // Only the steps this task uses are offered.
    expect(screen.queryByRole('combobox', { name: 'Model for tailor' })).toBeNull();
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Model for resume extract' }),
      'claude-sonnet-5-5',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Update estimate' }));
    expect(onChangeModels).toHaveBeenCalledWith({ resume_extract: 'claude-sonnet-5-5' });
  });

  it('offers Batch only from 10 jobs, with its half price and wait spelled out', async () => {
    const onBatchChange = vi.fn();
    const tailoring: StoredEstimate = {
      ...readResumeEstimate,
      rows: [
        {
          ...must(readResumeEstimate.rows[0]),
          step: 'tailor',
          label: 'Tailor for 12 jobs',
          apolloCredits: { low: 1, high: 4 },
        },
      ],
    };
    const { rerender } = render(
      <EstimateDialog
        estimate={tailoring}
        onRun={vi.fn()}
        onCancel={vi.fn()}
        tailorJobs={9}
        onBatchChange={onBatchChange}
      />,
    );
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Apollo credits' })).toBeTruthy();

    rerender(
      <EstimateDialog
        estimate={tailoring}
        onRun={vi.fn()}
        onCancel={vi.fn()}
        tailorJobs={12}
        onBatchChange={onBatchChange}
      />,
    );
    const batch = screen.getByRole('checkbox');
    expect(batch.closest('label')?.textContent).toContain('half price');
    expect(batch.closest('label')?.textContent).toContain('24 hours');
    await userEvent.click(batch);
    expect(onBatchChange).toHaveBeenCalledWith(true);
  });
});
