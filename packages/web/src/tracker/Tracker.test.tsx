// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer } from '../test/fake-server.ts';
import { Tracker } from './Tracker.tsx';

let server: FakeServer;
const rows = [
  {
    id: 'a1',
    jobId: 'j1',
    company: 'Northwind Robotics',
    title: 'Data Analyst',
    url: 'https://example.com/1',
    status: 'ready',
    relevance: 82,
    appliedAt: null,
    updatedAt: '2027-01-02T00:00:00Z',
  },
  {
    id: 'a2',
    jobId: 'j2',
    company: 'Globex Staffing',
    title: 'Operations Analyst',
    url: 'https://example.com/2',
    status: 'skipped',
    relevance: 41,
    appliedAt: null,
    updatedAt: '2027-01-02T00:00:00Z',
  },
];
beforeEach(() => {
  server = new FakeServer().on('GET /api/tracker', (_b, url) => {
    const status = url.searchParams.get('status');
    return {
      counts: { ready: 1, applied: 0, needs_you: 0, skipped: 1, emailed: 0 },
      rows: status ? rows.filter((r) => r.status === status) : rows,
    };
  });
  vi.stubGlobal('fetch', server.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Tracker', () => {
  it('lists every application with its status and filters by status', async () => {
    const user = userEvent.setup();
    render(<Tracker />);
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByRole('row', { name: /Operations Analyst/ }).textContent).toContain(
      'Skipped',
    );
    expect(screen.getByRole('button', { name: 'All (2)' })).toBeTruthy();
    for (const label of [
      'Ready (1)',
      'Applied (0)',
      'Needs you (0)',
      'Skipped (1)',
      'Emailed (0)',
    ]) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }
    await user.click(screen.getByRole('button', { name: 'Skipped (1)' }));
    await screen.findByRole('button', { name: 'Skipped (1)', pressed: true });
    expect(within(await screen.findByRole('table')).getAllByRole('row')).toHaveLength(2);
    expect(server.calls.at(-1)?.path).toBe('/api/tracker');
  });
});
